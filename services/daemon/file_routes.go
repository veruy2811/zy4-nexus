package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
)

func (a *app) containerFiles(operation string) http.HandlerFunc {
	return a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !namePattern.MatchString(name) || !strings.HasPrefix(name, "zy4-") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid managed container name"})
			return
		}
		path := r.URL.Query().Get("path")
		if len(path) > 1024 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file path exceeds 1024 bytes"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		labels, err := docker(ctx, "inspect", "--format", "{{ index .Config.Labels \"zy4.nexus.managed\" }}", name)
		if err != nil || strings.TrimSpace(string(labels)) != "true" {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "managed container not found"})
			return
		}
		binary, err := os.Executable()
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "file agent binary is unavailable"})
			return
		}
		var nonce [12]byte
		if _, err := rand.Read(nonce[:]); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create file agent identity"})
			return
		}
		agentPath := "/tmp/.zy4-file-agent-" + hex.EncodeToString(nonce[:])
		if _, err := docker(ctx, "cp", binary, name+":"+agentPath); err != nil {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "file agent could not be copied into the running server"})
			return
		}
		payload, err := json.Marshal(fileAgentRequest{Operation: operation, Path: path})
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "file request could not be encoded"})
			return
		}
		cmd := exec.CommandContext(ctx, "docker", "exec", "-i", name, agentPath, "--file-agent")
		cmd.Stdin = bytes.NewReader(payload)
		output, err := cmd.CombinedOutput()
		_, _ = docker(ctx, "exec", "-u", "0", name, "/bin/rm", "-f", agentPath)
		if err != nil {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "file operation requires a running server container"})
			return
		}
		var result fileAgentResponse
		if err := json.Unmarshal(output, &result); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "file agent returned invalid data"})
			return
		}
		if !result.OK {
			status := http.StatusBadRequest
			switch {
			case strings.Contains(result.Error, "not found"):
				status = http.StatusNotFound
			case strings.Contains(result.Error, "exceeds"):
				status = http.StatusRequestEntityTooLarge
			case strings.Contains(result.Error, "symlink"):
				status = http.StatusForbidden
			}
			writeJSON(w, status, map[string]string{"error": result.Error})
			return
		}
		writeJSON(w, http.StatusOK, result)
	})
}
