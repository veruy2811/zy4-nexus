package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"
	"syscall"
)

const maxManagedFileBytes = 8 * 1024 * 1024

type fileAgentRequest struct {
	Operation string `json:"operation"`
	Path string `json:"path"`
}

type fileEntry struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
	Size int64 `json:"size,omitempty"`
}

type fileAgentResponse struct {
	OK bool `json:"ok"`
	Error string `json:"error,omitempty"`
	Path string `json:"path,omitempty"`
	Entries []fileEntry `json:"entries,omitempty"`
	ContentBase64 string `json:"contentBase64,omitempty"`
	Size int64 `json:"size,omitempty"`
}

func splitManagedPath(value string) ([]string, error) {
	if len(value) > 1024 || strings.ContainsRune(value, 0) || strings.Contains(value, "\\") || strings.HasPrefix(value, "/") {
		return nil, errors.New("invalid path")
	}
	if value == "" { return []string{}, nil }
	parts := strings.Split(value, "/")
	if len(parts) > 64 { return nil, errors.New("path has too many components") }
	for _, part := range parts {
		if part == "" || part == "." || part == ".." || len(part) > 255 {
			return nil, errors.New("invalid path component")
		}
	}
	return parts, nil
}

func openManagedRoot() (int, error) {
	return syscall.Open("/home/container", syscall.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0)
}

func openManagedDirectory(root int, parts []string) (int, error) {
	fd, err := syscall.Dup(root)
	if err != nil { return -1, err }
	for _, part := range parts {
		next, openErr := syscall.Openat(fd, part, syscall.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0)
		_ = syscall.Close(fd)
		if openErr != nil { return -1, openErr }
		fd = next
	}
	return fd, nil
}

func openManagedParent(root int, parts []string) (int, string, error) {
	if len(parts) == 0 { return -1, "", errors.New("file path is required") }
	fd, err := openManagedDirectory(root, parts[:len(parts)-1])
	return fd, parts[len(parts)-1], err
}

func listManagedFiles(path string) fileAgentResponse {
	parts, err := splitManagedPath(path)
	if err != nil { return fileAgentResponse{Error: err.Error()} }
	root, err := openManagedRoot()
	if err != nil { return fileAgentResponse{Error: "server volume is unavailable"} }
	defer syscall.Close(root)
	fd, err := openManagedDirectory(root, parts)
	if err != nil { return fileAgentResponse{Error: "directory not found or contains a symlink"} }
	defer syscall.Close(fd)
	readFD, dupErr := syscall.Dup(fd)
	if dupErr != nil { return fileAgentResponse{Error: "directory could not be listed"} }
	dir := os.NewFile(uintptr(readFD), "managed-directory")
	entries, err := dir.ReadDir(501)
	_ = dir.Close()
	if err != nil && err != io.EOF { return fileAgentResponse{Error: "directory could not be listed"} }
	if len(entries) > 500 { return fileAgentResponse{Error: "directory contains more than 500 entries"} }
	result := make([]fileEntry, 0, len(entries))
	for _, entry := range entries {
		item := fileEntry{Name: entry.Name(), Kind: "other"}
		if entry.Type()&os.ModeSymlink != 0 {
			item.Kind = "symlink"
		} else {
			child, openErr := syscall.Openat(fd, entry.Name(), syscall.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0)
			if openErr != nil {
				if errors.Is(openErr, syscall.ELOOP) { item.Kind = "symlink" }
			} else {
				var stat syscall.Stat_t
				if syscall.Fstat(child, &stat) == nil {
					item.Size = stat.Size
					switch stat.Mode & syscall.S_IFMT {
					case syscall.S_IFDIR: item.Kind = "directory"
					case syscall.S_IFREG: item.Kind = "file"
					}
				}
				_ = syscall.Close(child)
			}
		}
		result = append(result, item)
	}
	return fileAgentResponse{OK: true, Path: path, Entries: result}
}

func readManagedFile(path string) fileAgentResponse {
	parts, err := splitManagedPath(path)
	if err != nil { return fileAgentResponse{Error: err.Error()} }
	root, err := openManagedRoot()
	if err != nil { return fileAgentResponse{Error: "server volume is unavailable"} }
	defer syscall.Close(root)
	parent, name, err := openManagedParent(root, parts)
	if err != nil { return fileAgentResponse{Error: "parent directory not found or contains a symlink"} }
	defer syscall.Close(parent)
	fd, err := syscall.Openat(parent, name, syscall.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0)
	if err != nil {
		if errors.Is(err, syscall.ELOOP) { return fileAgentResponse{Error: "symbolic links cannot be read"} }
		return fileAgentResponse{Error: "file not found or cannot be opened"}
	}
	file := os.NewFile(uintptr(fd), name)
	defer file.Close()
	var stat syscall.Stat_t
	if err := syscall.Fstat(fd, &stat); err != nil || stat.Mode&syscall.S_IFMT != syscall.S_IFREG {
		return fileAgentResponse{Error: "only regular files can be read"}
	}
	if stat.Size > maxManagedFileBytes { return fileAgentResponse{Error: "file exceeds the 8 MiB preview limit"} }
	data, err := io.ReadAll(io.LimitReader(file, maxManagedFileBytes+1))
	if err != nil || len(data) > maxManagedFileBytes { return fileAgentResponse{Error: "file could not be read or exceeds the preview limit"} }
	return fileAgentResponse{OK: true, Path: path, Size: int64(len(data)), ContentBase64: base64.StdEncoding.EncodeToString(data)}
}

func runFileAgent() {
	defer func() { _ = os.Remove(os.Args[0]) }()
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 4096))
	var response fileAgentResponse
	if err != nil {
		response = fileAgentResponse{Error: "request could not be read"}
	} else {
		var request fileAgentRequest
		decoder := json.NewDecoder(strings.NewReader(string(raw)))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&request) != nil {
			response = fileAgentResponse{Error: "invalid file operation request"}
		} else {
			switch request.Operation {
			case "list": response = listManagedFiles(request.Path)
			case "read": response = readManagedFile(request.Path)
			default: response = fileAgentResponse{Error: "unsupported file operation"}
			}
		}
	}
	_ = json.NewEncoder(os.Stdout).Encode(response)
}
