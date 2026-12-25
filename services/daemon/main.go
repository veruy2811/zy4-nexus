package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"sort"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type config struct {
	AllowedEnvKeys map[string]bool
	ControlPlaneURL string
	NodeID          string
	Listen       string
	Token        string
	AllowedImage map[string]bool
	MaxMemory    int64
	MaxCPUs      float64
}

type app struct {
	cfg config
}

type portMapping struct {
	HostPort int `json:"hostPort"`
	ContainerPort int `json:"containerPort"`
	Protocol string `json:"protocol"`
}

type createRequest struct {
	Name   string  `json:"name"`
	Image  string  `json:"image"`
	Memory int64   `json:"memoryMb"`
	CPUs   float64 `json:"cpus"`
	VolumeName string `json:"volumeName"`
	Ports []portMapping `json:"ports"`
	Environment map[string]string `json:"environment"`
}

var (
	namePattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$`)
	imagePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._/-]{0,127}(:[a-zA-Z0-9_.-]{1,64})?$`)
)

func loadConfig() (config, error) {
	token := os.Getenv("NODE_TOKEN")
	if len(token) < 48 {
		return config{}, errors.New("NODE_TOKEN must be at least 48 characters")
	}
	allowedEnv := make(map[string]bool)
	for _, item := range strings.Split(os.Getenv("ALLOWED_ENV_KEYS"), ",") {
		item = strings.TrimSpace(item)
		if item == "" { continue }
		if !regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,63}package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type config struct {
	AllowedEnvKeys map[string]bool
	ControlPlaneURL string
	NodeID          string
	Listen       string
	Token        string
	AllowedImage map[string]bool
	MaxMemory    int64
	MaxCPUs      float64
}

type app struct {
	cfg config
}

type portMapping struct {
	HostPort int `json:"hostPort"`
	ContainerPort int `json:"containerPort"`
	Protocol string `json:"protocol"`
}

type createRequest struct {
	Name   string  `json:"name"`
	Image  string  `json:"image"`
	Memory int64   `json:"memoryMb"`
	CPUs   float64 `json:"cpus"`
	VolumeName string `json:"volumeName"`
	Ports []portMapping `json:"ports"`
}

var (
	namePattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$`)
	imagePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._/-]{0,127}(:[a-zA-Z0-9_.-]{1,64})?$`)
)

func loadConfig() (config, error) {
	token := os.Getenv("NODE_TOKEN")
	if len(token) < 48 {
		return config{}, errors.New("NODE_TOKEN must be at least 48 characters")
	}
).MatchString(item) {
			return config{}, fmt.Errorf("invalid allowed environment key %q", item)
		}
		allowedEnv[item] = true
	}
	images := make(map[string]bool)
	for _, item := range strings.Split(os.Getenv("ALLOWED_IMAGES"), ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if !imagePattern.MatchString(item) {
			return config{}, fmt.Errorf("invalid allowed image %q", item)
		}
		images[item] = true
	}
	if len(images) == 0 {
		return config{}, errors.New("ALLOWED_IMAGES must contain at least one exact image reference")
	}
	maxMemory := int64(8192)
	if raw := os.Getenv("MAX_MEMORY_MB"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 256 {
			return config{}, errors.New("MAX_MEMORY_MB must be an integer >= 256")
		}
		maxMemory = n
	}
	maxCPUs := 4.0
	if raw := os.Getenv("MAX_CPUS"); raw != "" {
		n, err := strconv.ParseFloat(raw, 64)
		if err != nil || n < 0.25 {
			return config{}, errors.New("MAX_CPUS must be >= 0.25")
		}
		maxCPUs = n
	}
	controlPlaneURL := strings.TrimSpace(os.Getenv("CONTROL_PLANE_URL"))
	nodeID := strings.TrimSpace(os.Getenv("NODE_ID"))
	if (controlPlaneURL == "") != (nodeID == "") {
		return config{}, errors.New("CONTROL_PLANE_URL and NODE_ID must be configured together")
	}
	if controlPlaneURL != "" {
		u, err := url.Parse(controlPlaneURL)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return config{}, errors.New("CONTROL_PLANE_URL must be a valid HTTPS URL")
		}
		if !regexp.MustCompile("^[0-9a-fA-F-]{36}$").MatchString(nodeID) {
			return config{}, errors.New("NODE_ID must be a UUID")
		}
	}
	return config{
		ControlPlaneURL: controlPlaneURL,
		NodeID:          nodeID,
		Listen:           envOr("LISTEN_ADDR", "0.0.0.0:4080"),
		Token:            token,
		AllowedImage:     images,
		AllowedEnvKeys:   allowedEnv,
		MaxMemory:        maxMemory,
		MaxCPUs:          maxCPUs,
	}, nil
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" { return value }
	return fallback
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func (a *app) authenticate(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		provided := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if provided == r.Header.Get("Authorization") || len(provided) != len(a.cfg.Token) ||
			subtle.ConstantTimeCompare([]byte(provided), []byte(a.cfg.Token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": map[string]string{"code":"UNAUTHORIZED","message":"Valid node bearer token required"}})
			return
		}
		next(w, r)
	}
}

func decodeBody(w http.ResponseWriter, r *http.Request, target any) bool {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error":"method not allowed"})
		return false
	}
	contentType := strings.ToLower(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]))
	if contentType != "application/json" {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error":"application/json required"})
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid request body"})
		return false
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error":"request must contain exactly one JSON object"})
		return false
	}
	return true
}

func docker(ctx context.Context, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "docker", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("docker operation failed: %s", strings.TrimSpace(string(out)))
	}
	return out, nil
}

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if _, err := docker(ctx, "info", "--format", "{{.ServerVersion}}"); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status":"unavailable","docker":"unavailable"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status":"ok","service":"zy4-nexus-node-daemon"})
	})
	mux.HandleFunc("GET /v1/containers", a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		out, err := docker(ctx, "ps", "-a", "--filter", "label=zy4.nexus.managed=true", "--format", "{{json .}}")
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error":"container listing failed"})
			return
		}
		lines := strings.Split(strings.TrimSpace(string(out)), "\n")
		items := make([]json.RawMessage, 0, len(lines))
		for _, line := range lines {
			if line == "" { continue }
			var item map[string]any
			if json.Unmarshal([]byte(line), &item) == nil {
				raw, _ := json.Marshal(item)
				items = append(items, raw)
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"data":items})
	}))
	mux.HandleFunc("POST /v1/containers", a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		var body createRequest
		if !decodeBody(w, r, &body) { return }
		if !namePattern.MatchString(body.Name) || !strings.HasPrefix(body.Name, "zy4-") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid managed container name"})
			return
		}
		if !imagePattern.MatchString(body.Image) || !a.cfg.AllowedImage[body.Image] {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"image is not in the node allowlist"})
			return
		}
		if body.Memory < 256 || body.Memory > a.cfg.MaxMemory || body.CPUs < 0.25 || body.CPUs > a.cfg.MaxCPUs {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"requested resources exceed node policy"})
			return
		}
		if !namePattern.MatchString(body.VolumeName) || !strings.HasPrefix(body.VolumeName, "zy4-data-") || len(body.Ports) > 16 || len(body.Environment) > 32 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid persistent volume, environment, or port mapping"})
			return
		}
		for key, value := range body.Environment {
			if !regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,63}package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type config struct {
	AllowedEnvKeys map[string]bool
	ControlPlaneURL string
	NodeID          string
	Listen       string
	Token        string
	AllowedImage map[string]bool
	MaxMemory    int64
	MaxCPUs      float64
}

type app struct {
	cfg config
}

type portMapping struct {
	HostPort int `json:"hostPort"`
	ContainerPort int `json:"containerPort"`
	Protocol string `json:"protocol"`
}

type createRequest struct {
	Name   string  `json:"name"`
	Image  string  `json:"image"`
	Memory int64   `json:"memoryMb"`
	CPUs   float64 `json:"cpus"`
	VolumeName string `json:"volumeName"`
	Ports []portMapping `json:"ports"`
	Environment map[string]string `json:"environment"`
}

var (
	namePattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$`)
	imagePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._/-]{0,127}(:[a-zA-Z0-9_.-]{1,64})?$`)
)

func loadConfig() (config, error) {
	token := os.Getenv("NODE_TOKEN")
	if len(token) < 48 {
		return config{}, errors.New("NODE_TOKEN must be at least 48 characters")
	}
	allowedEnv := make(map[string]bool)
	for _, item := range strings.Split(os.Getenv("ALLOWED_ENV_KEYS"), ",") {
		item = strings.TrimSpace(item)
		if item == "" { continue }
		if !regexp.MustCompile(`^[A-Z][A-Z0-9_]{0,63}package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"runtime"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type config struct {
	AllowedEnvKeys map[string]bool
	ControlPlaneURL string
	NodeID          string
	Listen       string
	Token        string
	AllowedImage map[string]bool
	MaxMemory    int64
	MaxCPUs      float64
}

type app struct {
	cfg config
}

type portMapping struct {
	HostPort int `json:"hostPort"`
	ContainerPort int `json:"containerPort"`
	Protocol string `json:"protocol"`
}

type createRequest struct {
	Name   string  `json:"name"`
	Image  string  `json:"image"`
	Memory int64   `json:"memoryMb"`
	CPUs   float64 `json:"cpus"`
	VolumeName string `json:"volumeName"`
	Ports []portMapping `json:"ports"`
}

var (
	namePattern = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$`)
	imagePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._/-]{0,127}(:[a-zA-Z0-9_.-]{1,64})?$`)
)

func loadConfig() (config, error) {
	token := os.Getenv("NODE_TOKEN")
	if len(token) < 48 {
		return config{}, errors.New("NODE_TOKEN must be at least 48 characters")
	}
).MatchString(item) {
			return config{}, fmt.Errorf("invalid allowed environment key %q", item)
		}
		allowedEnv[item] = true
	}
	images := make(map[string]bool)
	for _, item := range strings.Split(os.Getenv("ALLOWED_IMAGES"), ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if !imagePattern.MatchString(item) {
			return config{}, fmt.Errorf("invalid allowed image %q", item)
		}
		images[item] = true
	}
	if len(images) == 0 {
		return config{}, errors.New("ALLOWED_IMAGES must contain at least one exact image reference")
	}
	maxMemory := int64(8192)
	if raw := os.Getenv("MAX_MEMORY_MB"); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 256 {
			return config{}, errors.New("MAX_MEMORY_MB must be an integer >= 256")
		}
		maxMemory = n
	}
	maxCPUs := 4.0
	if raw := os.Getenv("MAX_CPUS"); raw != "" {
		n, err := strconv.ParseFloat(raw, 64)
		if err != nil || n < 0.25 {
			return config{}, errors.New("MAX_CPUS must be >= 0.25")
		}
		maxCPUs = n
	}
	controlPlaneURL := strings.TrimSpace(os.Getenv("CONTROL_PLANE_URL"))
	nodeID := strings.TrimSpace(os.Getenv("NODE_ID"))
	if (controlPlaneURL == "") != (nodeID == "") {
		return config{}, errors.New("CONTROL_PLANE_URL and NODE_ID must be configured together")
	}
	if controlPlaneURL != "" {
		u, err := url.Parse(controlPlaneURL)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return config{}, errors.New("CONTROL_PLANE_URL must be a valid HTTPS URL")
		}
		if !regexp.MustCompile("^[0-9a-fA-F-]{36}$").MatchString(nodeID) {
			return config{}, errors.New("NODE_ID must be a UUID")
		}
	}
	return config{
		ControlPlaneURL: controlPlaneURL,
		NodeID:          nodeID,
		Listen:           envOr("LISTEN_ADDR", "0.0.0.0:4080"),
		Token:            token,
		AllowedImage:     images,
		AllowedEnvKeys:   allowedEnv,
		MaxMemory:        maxMemory,
		MaxCPUs:          maxCPUs,
	}, nil
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" { return value }
	return fallback
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func (a *app) authenticate(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		provided := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if provided == r.Header.Get("Authorization") || len(provided) != len(a.cfg.Token) ||
			subtle.ConstantTimeCompare([]byte(provided), []byte(a.cfg.Token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": map[string]string{"code":"UNAUTHORIZED","message":"Valid node bearer token required"}})
			return
		}
		next(w, r)
	}
}

func decodeBody(w http.ResponseWriter, r *http.Request, target any) bool {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error":"method not allowed"})
		return false
	}
	contentType := strings.ToLower(strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0]))
	if contentType != "application/json" {
		writeJSON(w, http.StatusUnsupportedMediaType, map[string]string{"error":"application/json required"})
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid request body"})
		return false
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error":"request must contain exactly one JSON object"})
		return false
	}
	return true
}

func docker(ctx context.Context, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "docker", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("docker operation failed: %s", strings.TrimSpace(string(out)))
	}
	return out, nil
}

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if _, err := docker(ctx, "info", "--format", "{{.ServerVersion}}"); err != nil {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status":"unavailable","docker":"unavailable"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status":"ok","service":"zy4-nexus-node-daemon"})
	})
	mux.HandleFunc("GET /v1/containers", a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		out, err := docker(ctx, "ps", "-a", "--filter", "label=zy4.nexus.managed=true", "--format", "{{json .}}")
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error":"container listing failed"})
			return
		}
		lines := strings.Split(strings.TrimSpace(string(out)), "\n")
		items := make([]json.RawMessage, 0, len(lines))
		for _, line := range lines {
			if line == "" { continue }
			var item map[string]any
			if json.Unmarshal([]byte(line), &item) == nil {
				raw, _ := json.Marshal(item)
				items = append(items, raw)
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"data":items})
	}))
	mux.HandleFunc("POST /v1/containers", a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		var body createRequest
		if !decodeBody(w, r, &body) { return }
		if !namePattern.MatchString(body.Name) || !strings.HasPrefix(body.Name, "zy4-") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid managed container name"})
			return
		}
		if !imagePattern.MatchString(body.Image) || !a.cfg.AllowedImage[body.Image] {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"image is not in the node allowlist"})
			return
		}
		if body.Memory < 256 || body.Memory > a.cfg.MaxMemory || body.CPUs < 0.25 || body.CPUs > a.cfg.MaxCPUs {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"requested resources exceed node policy"})
			return
		}
		if !namePattern.MatchString(body.VolumeName) || !strings.HasPrefix(body.VolumeName, "zy4-data-") || len(body.Ports) > 16 || len(body.Environment) > 32 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid persistent volume, environment, or port mapping"})
			return
		}
).MatchString(key) || !a.cfg.AllowedEnvKeys[key] || len(value) > 256 || strings.ContainsAny(value, "\x00\r\n") {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error":"environment variable is not allowed or has an invalid value"})
				return
			}
		}
		seenPorts := make(map[string]bool)
		for _, port := range body.Ports {
			key := fmt.Sprintf("%d/%s", port.HostPort, port.Protocol)
			if port.HostPort < 1024 || port.HostPort > 65535 || port.ContainerPort < 1 || port.ContainerPort > 65535 ||
				(port.Protocol != "tcp" && port.Protocol != "udp") || seenPorts[key] {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid or duplicate port mapping"})
				return
			}
			seenPorts[key] = true
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()
		if _, err := docker(ctx, "volume", "create", "--label", "zy4.nexus.managed=true", body.VolumeName); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error":"persistent volume creation failed"})
			return
		}
		args := []string{"run", "-d", "--name", body.Name,
			"--label", "zy4.nexus.managed=true",
			"--label", "zy4.nexus.name=" + body.Name,
			"--memory", fmt.Sprintf("%dm", body.Memory),
			"--cpus", strconv.FormatFloat(body.CPUs, 'f', 2, 64),
			"--pids-limit", "256",
			"--restart", "unless-stopped",
			"--mount", "type=volume,src=" + body.VolumeName + ",dst=/home/container"}
		for _, port := range body.Ports {
			args = append(args, "--publish", fmt.Sprintf("%d:%d/%s", port.HostPort, port.ContainerPort, port.Protocol))
		}
		envKeys := make([]string, 0, len(body.Environment))
		for key := range body.Environment { envKeys = append(envKeys, key) }
		sort.Strings(envKeys)
		for _, key := range envKeys { args = append(args, "--env", key+"="+body.Environment[key]) }
		args = append(args, body.Image)
		out, err := docker(ctx, args...)
		if err != nil {
			_, _ = docker(context.Background(), "volume", "rm", body.VolumeName)
			writeJSON(w, http.StatusBadGateway, map[string]string{"error":"container creation failed"})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"id":strings.TrimSpace(string(out)),"name":body.Name,"volumeName":body.VolumeName,"status":"created"})
	}))
	mux.HandleFunc("POST /v1/containers/{name}/start", a.containerAction("start"))
	mux.HandleFunc("POST /v1/containers/{name}/stop", a.containerAction("stop"))
	mux.HandleFunc("POST /v1/containers/{name}/restart", a.containerAction("restart"))
	mux.HandleFunc("DELETE /v1/containers/{name}", a.containerAction("rm"))
	mux.HandleFunc("DELETE /v1/volumes/{name}", a.volumeDelete())
	return mux
}

func (a *app) volumeDelete() http.HandlerFunc {
	return a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !namePattern.MatchString(name) || !strings.HasPrefix(name, "zy4-data-") {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid managed volume name"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		labels, err := docker(ctx, "volume", "inspect", "--format", "{{ index .Labels \"zy4.nexus.managed\" }}", name)
		if err != nil || strings.TrimSpace(string(labels)) != "true" {
			writeJSON(w, http.StatusNotFound, map[string]string{"error":"managed volume not found"})
			return
		}
		if _, err := docker(ctx, "volume", "rm", name); err != nil {
			writeJSON(w, http.StatusConflict, map[string]string{"error":"volume is still in use or could not be removed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"name":name,"deleted": "true"})
	})
}

func (a *app) containerAction(action string) http.HandlerFunc {
	return a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !namePattern.MatchString(name) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid container name"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		// Never operate on containers outside this daemon's ownership boundary.
		checkCtx, checkCancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer checkCancel()
		labels, inspectErr := docker(checkCtx, "inspect", "--format", "{{ index .Config.Labels \"zy4.nexus.managed\" }}", name)
		if inspectErr != nil || strings.TrimSpace(string(labels)) != "true" {
			writeJSON(w, http.StatusNotFound, map[string]string{"error":"managed container not found"})
			return
		}
		args := []string{action}
		if action == "stop" { args = append(args, "--time", "10") }
		if action == "rm" { args = append(args, "-f") }
		args = append(args, name)
		if _, err := docker(ctx, args...); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error":"container operation failed"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"name":name,"action":action,"status":"ok"})
	})
}

type heartbeatPayload struct {
	NodeID string `json:"nodeId"`
	DaemonVersion string `json:"daemonVersion"`
	DockerVersion string `json:"dockerVersion"`
	CPUCores int `json:"cpuCores"`
	MemoryTotalMB int64 `json:"memoryTotalMb"`
	MemoryFreeMB int64 `json:"memoryFreeMb"`
	ContainersCount int `json:"containersCount"`
}

func hostMemoryMB() (int64, int64, error) {
	data, err := os.ReadFile("/proc/meminfo")
	if err != nil { return 0, 0, err }
	var total, available int64
	for _, line := range strings.Split(string(data), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 { continue }
		value, parseErr := strconv.ParseInt(fields[1], 10, 64)
		if parseErr != nil { continue }
		switch strings.TrimSuffix(fields[0], ":") {
		case "MemTotal": total = value / 1024
		case "MemAvailable": available = value / 1024
		}
	}
	if total < 256 || available < 0 || available > total { return 0, 0, errors.New("host memory metrics unavailable") }
	return total, available, nil
}

func collectHeartbeat(ctx context.Context, nodeID string) (heartbeatPayload, error) {
	total, free, err := hostMemoryMB()
	if err != nil { return heartbeatPayload{}, err }
	dockerVersion, err := docker(ctx, "version", "--format", "{{.Server.Version}}")
	if err != nil { return heartbeatPayload{}, err }
	containers, err := docker(ctx, "ps", "-aq", "--filter", "label=zy4.nexus.managed=true")
	if err != nil { return heartbeatPayload{}, err }
	count := 0
	for _, line := range strings.Split(strings.TrimSpace(string(containers)), "\n") {
		if strings.TrimSpace(line) != "" { count++ }
	}
	return heartbeatPayload{
		NodeID: nodeID, DaemonVersion: "0.1.0", DockerVersion: strings.TrimSpace(string(dockerVersion)),
		CPUCores: runtime.NumCPU(), MemoryTotalMB: total, MemoryFreeMB: free, ContainersCount: count,
	}, nil
}

func heartbeatLoop(ctx context.Context, cfg config) {
	if cfg.ControlPlaneURL == "" { return }
	client := &http.Client{Timeout: 10 * time.Second}
	send := func() {
		requestCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
		defer cancel()
		payload, err := collectHeartbeat(requestCtx, cfg.NodeID)
		if err != nil { log.Printf("node heartbeat metrics unavailable: %v", err); return }
		body, err := json.Marshal(payload)
		if err != nil { log.Printf("node heartbeat encode failed: %v", err); return }
		req, err := http.NewRequestWithContext(requestCtx, http.MethodPost, cfg.ControlPlaneURL, bytes.NewReader(body))
		if err != nil { log.Printf("node heartbeat request failed: %v", err); return }
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer "+cfg.Token)
		resp, err := client.Do(req)
		if err != nil { log.Printf("node heartbeat delivery failed: %v", err); return }
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			log.Printf("node heartbeat rejected by control plane: HTTP %d", resp.StatusCode)
		}
	}
	send()
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done(): return
		case <-ticker.C: send()
		}
	}
}

func main() {
	cfg, err := loadConfig()
	if err != nil { log.Fatal(err) }
	if cfg.Listen != "127.0.0.1:4080" && (os.Getenv("TLS_CERT_FILE") == "" || os.Getenv("TLS_KEY_FILE") == "") {
		log.Fatal("TLS_CERT_FILE and TLS_KEY_FILE are required when daemon is not bound to loopback")
	}
	handler := &app{cfg:cfg}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go heartbeatLoop(ctx, cfg)
	server := &http.Server{
		Addr: cfg.Listen, Handler: handler.routes(),
		ReadHeaderTimeout: 5*time.Second, ReadTimeout: 10*time.Second,
		WriteTimeout: 2*time.Minute, IdleTimeout: 60*time.Second,
		MaxHeaderBytes: 8192,
	}
	log.Printf("ZY4 Nexus node daemon listening on %s", cfg.Listen)
	var serveErr error
	if cfg.Listen == "127.0.0.1:4080" {
		serveErr = server.ListenAndServe()
	} else {
		serveErr = server.ListenAndServeTLS(os.Getenv("TLS_CERT_FILE"), os.Getenv("TLS_KEY_FILE"))
	}
	if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) { log.Fatal(serveErr) }
}
