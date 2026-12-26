package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLoadConfigRequiresLongToken(t *testing.T) {
	t.Setenv("NODE_TOKEN", "short")
	t.Setenv("ALLOWED_IMAGES", "itzg/minecraft-server:java21")
	if _, err := loadConfig(); err == nil {
		t.Fatal("expected short token to be rejected")
	}
}

func TestLoadConfigAllowlist(t *testing.T) {
	t.Setenv("NODE_TOKEN", strings.Repeat("a", 64))
	t.Setenv("ALLOWED_IMAGES", "itzg/minecraft-server:java21")
	t.Setenv("ALLOWED_ENV_KEYS", "EULA,VERSION")
	cfg, err := loadConfig()
	if err != nil { t.Fatal(err) }
	if !cfg.AllowedImage["itzg/minecraft-server:java21"] { t.Fatal("image missing from allowlist") }
	if cfg.AllowedImage["ubuntu:latest"] { t.Fatal("unexpected image allowlisted") }
	if !cfg.AllowedEnvKeys["EULA"] || !cfg.AllowedEnvKeys["VERSION"] { t.Fatal("expected startup environment keys missing") }
	if cfg.AllowedEnvKeys["PATH"] { t.Fatal("unexpected environment key allowlisted") }
}

func TestUnauthorizedRequest(t *testing.T) {
	a := &app{cfg: config{Token: strings.Repeat("x", 64)}}
	handler := a.authenticate(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(204)
	})
	req := httptest.NewRequest("GET", "/v1/test", nil)
	res := httptest.NewRecorder()
	handler(res, req)
	if res.Code != 401 { t.Fatalf("expected 401, got %d", res.Code) }
}

func TestCreateRequestRejectsUnknownFields(t *testing.T) {
	req := httptest.NewRequest("POST", "/", strings.NewReader(`{"name":"abc","exec":"id"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	var body createRequest
	if decodeBody(rec, req, &body) { t.Fatal("unknown field should be rejected") }
	if rec.Code != 400 { t.Fatalf("expected 400, got %d", rec.Code) }
}

func TestNameValidation(t *testing.T) {
	if !namePattern.MatchString("mc-survival_01") { t.Fatal("valid name rejected") }
	if namePattern.MatchString("../../etc") { t.Fatal("path traversal accepted") }
}

func TestLoadConfigRejectsInvalidEnvironmentKey(t *testing.T) {
	t.Setenv("NODE_TOKEN", strings.Repeat("a", 64))
	t.Setenv("ALLOWED_IMAGES", "itzg/minecraft-server:java21")
	t.Setenv("ALLOWED_ENV_KEYS", "PATH=evil")
	if _, err := loadConfig(); err == nil {
		t.Fatal("expected invalid environment key to be rejected")
	}
}

func TestConsoleLogsRequiresNodeAuthentication(t *testing.T) {
	a := &app{cfg: config{Token: strings.Repeat("x", 64)}}
	req := httptest.NewRequest("GET", "/v1/containers/zy4-demo/logs?tail=100", nil)
	res := httptest.NewRecorder()
	a.routes().ServeHTTP(res, req)
	if res.Code != http.StatusUnauthorized {
		t.Fatalf("expected unauthorized console request, got %d", res.Code)
	}
}
