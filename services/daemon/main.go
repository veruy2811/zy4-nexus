package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type config struct {
	Listen       string
	Token        string
	AllowedImage map[string]bool
	MaxMemory    int64
	MaxCPUs      float64
}

type app struct {
	cfg config
}

type createRequest struct {
	Name   string  `json:"name"`
	Image  string  `json:"image"`
	Memory int64   `json:"memoryMb"`
	CPUs   float64 `json:"cpus"`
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
	images := make(map[string]bool)
	for _, item := range strings.Split(os.Getenv("ALLOWED_IMAGES"), ",") {
		item = strings.TrimSpace(item)
		if item != "" {
			if !imagePattern.MatchString(item) {
				return config{}, fmt.Errorf("invalid allowed image %q", item)
			}
			images[item] = true
		}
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
	return config{
		Listen: envOr("LISTEN_ADDR", "0.0.0.0:4080"),
		Token: token, AllowedImage: images,
		MaxMemory: maxMemory, MaxCPUs: maxCPUs,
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
		if !namePattern.MatchString(body.Name) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error":"invalid container name"})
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
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()
		args := []string{"run", "-d", "--name", body.Name,
			"--label", "zy4.nexus.managed=true",
			"--label", "zy4.nexus.name=" + body.Name,
			"--memory", fmt.Sprintf("%dm", body.Memory),
			"--cpus", strconv.FormatFloat(body.CPUs, 'f', 2, 64),
			"--pids-limit", "256",
			"--restart", "unless-stopped",
			body.Image}
		out, err := docker(ctx, args...)
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error":"container creation failed"})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"id":strings.TrimSpace(string(out)),"name":body.Name,"status":"created"})
	}))
	mux.HandleFunc("POST /v1/containers/{name}/start", a.containerAction("start"))
	mux.HandleFunc("POST /v1/containers/{name}/stop", a.containerAction("stop"))
	mux.HandleFunc("DELETE /v1/containers/{name}", a.containerAction("rm"))
	return mux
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

func main() {
	cfg, err := loadConfig()
	if err != nil { log.Fatal(err) }
	if cfg.Listen != "127.0.0.1:4080" && (os.Getenv("TLS_CERT_FILE") == "" || os.Getenv("TLS_KEY_FILE") == "") {
		log.Fatal("TLS_CERT_FILE and TLS_KEY_FILE are required when daemon is not bound to loopback")
	}
	handler := &app{cfg:cfg}
	server := &http.Server{
		Addr: cfg.Listen, Handler: handler.routes(),
		ReadHeaderTimeout: 5*time.Second, ReadTimeout: 10*time.Second,
		WriteTimeout: 2*time.Minute, IdleTimeout: 60*time.Second,
		MaxHeaderBytes: 8192,
	}
	log.Printf("ZY4 Nexus node daemon listening on %s", cfg.Listen)
	if cfg.Listen == "127.0.0.1:4080" {
		log.Fatal(server.ListenAndServe())
	}
	log.Fatal(server.ListenAndServeTLS(os.Getenv("TLS_CERT_FILE"), os.Getenv("TLS_KEY_FILE")))
}
