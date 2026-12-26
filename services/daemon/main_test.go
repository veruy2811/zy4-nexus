package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"strings"
	"testing"
	"time"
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

func TestCreateRequestAcceptsEggScriptAnd64EnvironmentValues(t *testing.T) {
	env := make(map[string]string, 64)
	for i := 0; i < 64; i++ {
		env[fmt.Sprintf("EGG_VAR_%02d", i)] = strings.Repeat("x", 1024)
	}
	payload, err := json.Marshal(createRequest{
		Name: "zy4-test", Image: "itzg/minecraft-server:java21",
		Memory: 1024, CPUs: 1, VolumeName: "zy4-data-test", Environment: env,
		InstallationImage: "ghcr.io/pterodactyl/installers:alpine",
		InstallationScript: strings.Repeat("x", 48*1024),
	})
	if err != nil { t.Fatal(err) }
	if len(payload) <= 96*1024 || len(payload) > 128*1024 {
		t.Fatalf("test payload size outside expected range: %d", len(payload))
	}
	req := httptest.NewRequest("POST", "/", strings.NewReader(string(payload)))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	var body createRequest
	if !decodeBody(rec, req, &body) {
		t.Fatalf("bounded Egg script and environment payload rejected: status %d", rec.Code)
	}
	if len(body.Environment) != 64 || len(body.InstallationScript) != 48*1024 {
		t.Fatalf("Egg payload decoded incorrectly: env=%d script=%d", len(body.Environment), len(body.InstallationScript))
	}
}

func TestValidEnvironmentAllowsEggValuesUpTo1024Bytes(t *testing.T) {
	allowed := map[string]bool{"SERVER_JARFILE": true}
	if !validEnvironment(map[string]string{"SERVER_JARFILE": strings.Repeat("a", 1024)}, allowed) {
		t.Fatal("expected 1024-byte Egg environment value to be accepted")
	}
	if validEnvironment(map[string]string{"SERVER_JARFILE": strings.Repeat("a", 1025)}, allowed) {
		t.Fatal("expected oversized Egg environment value to be rejected")
	}
	if validEnvironment(map[string]string{"SERVER_JARFILE": "bad\nvalue"}, allowed) {
		t.Fatal("expected control characters to be rejected")
	}
	if validEnvironment(map[string]string{"PATH": "safe"}, allowed) {
		t.Fatal("expected unapproved environment key to be rejected")
	}
}

func TestContainerRunArgsApplyIsolationDefaults(t *testing.T) {
	body := createRequest{
		Name: "zy4-test", Image: "itzg/minecraft-server:java21",
		Memory: 2048, CPUs: 2, VolumeName: "zy4-data-test",
		Ports: []portMapping{{HostPort: 25565, ContainerPort: 25565, Protocol: "tcp"}},
		Environment: map[string]string{"EULA": "TRUE"},
	}
	args := containerRunArgs(body)
	joined := strings.Join(args, " ")
	for _, required := range []string{"--cap-drop ALL", "--security-opt no-new-privileges:true", "--network bridge", "--pids-limit 256", "--init", "dst=/home/container", "25565:25565/tcp"} {
		if !strings.Contains(joined, required) {
			t.Fatalf("expected Docker arguments to contain %q; got %s", required, joined)
		}
	}
	for _, forbidden := range []string{"--privileged", "--network host", "type=bind", "/var/run/docker.sock"} {
		if strings.Contains(joined, forbidden) {
			t.Fatalf("Docker arguments must not contain %q; got %s", forbidden, joined)
		}
	}
}

func TestContainerRunArgsUseInContainerEggStartup(t *testing.T) {
	body := createRequest{
		Name: "zy4-egg", Image: "ghcr.io/pterodactyl/yolks:java_21",
		Memory: 2048, CPUs: 2, VolumeName: "zy4-data-egg",
		Environment: map[string]string{"SERVER_JARFILE": "server.jar"},
		StartupCommand: "java -jar ${SERVER_JARFILE}",
	}
	args := containerRunArgs(body)
	joined := strings.Join(args, " ")
	for _, required := range []string{"--entrypoint /bin/bash", "ghcr.io/pterodactyl/yolks:java_21", "-c java -jar ${SERVER_JARFILE}"} {
		if !strings.Contains(joined, required) {
			t.Fatalf("expected Egg startup arguments to contain %q; got %s", required, joined)
		}
	}
	if strings.Contains(body.StartupCommand, body.Environment["SERVER_JARFILE"]) {
		t.Fatal("environment value must not be interpolated into shell source")
	}
}

func TestValidStartupCommandRejectsOversizeAndControlCharacters(t *testing.T) {
	if !validStartupCommand("java -jar ${SERVER_JARFILE}") { t.Fatal("valid startup command rejected") }
	if validStartupCommand(strings.Repeat("x", 2049)) { t.Fatal("oversized startup command accepted") }
	if validStartupCommand("java\nwhoami") { t.Fatal("startup command with newline accepted") }
}

func TestInstallationRunArgsAreIsolated(t *testing.T) {
	body := createRequest{
		Image: "ghcr.io/pterodactyl/yolks:java_21", Memory: 4096, CPUs: 4,
		VolumeName: "zy4-data-test", InstallationImage: "ghcr.io/pterodactyl/installers:alpine",
		InstallationScript: "echo install", InstallationEntrypoint: "ash",
		Environment: map[string]string{"SERVER_JARFILE": "server.jar"},
	}
	args := installationRunArgs(body, "zy4-install-test")
	joined := strings.Join(args, " ")
	for _, required := range []string{"--rm", "--network bridge", "--cap-drop ALL", "--cap-add CHOWN", "--security-opt no-new-privileges:true", "--pids-limit 128", "dst=/mnt/server", "--entrypoint /bin/ash", "ghcr.io/pterodactyl/installers:alpine", "-c echo install"} {
		if !strings.Contains(joined, required) { t.Fatalf("missing installer isolation option %q: %s", required, joined) }
	}
	for _, forbidden := range []string{"--privileged", "--network host", "type=bind", "/var/run/docker.sock"} {
		if strings.Contains(joined, forbidden) { t.Fatalf("installer must not receive %q: %s", forbidden, joined) }
	}
}

func TestValidInstallationScriptBounds(t *testing.T) {
	if !validInstallationScript("echo ok\nmkdir -p /mnt/server") { t.Fatal("valid script rejected") }
	if !validInstallationScript(strings.Repeat("x", 48*1024)) { t.Fatal("script at size limit rejected") }
	if validInstallationScript(strings.Repeat("x", 48*1024+1)) { t.Fatal("oversized script accepted") }
	if validInstallationScript("bad\x00script") { t.Fatal("NUL in script accepted") }
}

func TestValidInstallationEntrypointAllowlist(t *testing.T) {
	for _, shell := range []string{"", "bash", "/bin/bash", "ash", "/bin/ash", "sh", "/bin/sh"} {
		if !validInstallationEntrypoint(shell) { t.Fatalf("expected %q to be accepted", shell) }
	}
	for _, shell := range []string{"../../bin/sh", "python", "bash -c id"} {
		if validInstallationEntrypoint(shell) { t.Fatalf("expected %q to be rejected", shell) }
	}
}

func TestRunInstallationDockerIntegration(t *testing.T) {
	if os.Getenv("ZY4_DOCKER_INTEGRATION") != "1" { t.Skip("Docker integration is enabled only in CI") }
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	if _, err := docker(ctx, "pull", "alpine:3.21"); err != nil { t.Fatalf("pull installer smoke-test image: %v", err) }
	volume := fmt.Sprintf("zy4-data-it-%d", time.Now().UnixNano())
	if _, err := docker(ctx, "volume", "create", "--label", "zy4.nexus.managed=true", volume); err != nil { t.Fatalf("create test volume: %v", err) }
	defer func() { cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second); defer cancel(); _, _ = docker(cleanup, "volume", "rm", volume) }()
	body := createRequest{
		Memory: 256, CPUs: 0.25, VolumeName: volume,
		InstallationImage: "alpine:3.21", InstallationEntrypoint: "ash",
		InstallationScript: "printf 'zy4-installer-ok' > /mnt/server/proof.txt",
	}
	if err := runInstallation(ctx, body); err != nil { t.Fatalf("run isolated installer: %v", err) }
	out, err := docker(ctx, "run", "--rm", "--network", "none", "--mount", "type=volume,src="+volume+",dst=/mnt/server", "alpine:3.21", "cat", "/mnt/server/proof.txt")
	if err != nil { t.Fatalf("read installer output: %v", err) }
	if strings.TrimSpace(string(out)) != "zy4-installer-ok" { t.Fatalf("unexpected installer output: %q", string(out)) }
}

func TestContainerRunArgsDockerIntegration(t *testing.T) {
	if os.Getenv("ZY4_DOCKER_INTEGRATION") != "1" { t.Skip("Docker integration is enabled only in CI") }
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	if _, err := docker(ctx, "pull", "alpine:3.21"); err != nil { t.Fatalf("pull runtime smoke-test image: %v", err) }
	id := time.Now().UnixNano()
	name := fmt.Sprintf("zy4-it-%d", id)
	volume := fmt.Sprintf("zy4-data-it-%d", id)
	if _, err := docker(ctx, "volume", "create", "--label", "zy4.nexus.managed=true", volume); err != nil { t.Fatalf("create runtime test volume: %v", err) }
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_, _ = docker(cleanup, "rm", "-f", name)
		_, _ = docker(cleanup, "volume", "rm", volume)
	}()
	body := createRequest{
		Name: name, Image: "ubuntu:24.04", Memory: 256, CPUs: 0.25, VolumeName: volume,
		Environment: map[string]string{"SERVER_JARFILE": "server.jar"},
		StartupCommand: "printf '%s' \"$SERVER_JARFILE\" > /home/container/proof.txt",
	}
	args := containerRunArgs(body)
	foreground := make([]string, 0, len(args))
	for i := 0; i < len(args); i++ {
		if args[i] == "-d" { args[i] = "--rm" }
		if args[i] == "--restart" { i++; continue }
		foreground = append(foreground, args[i])
	}
	if _, err := docker(ctx, foreground...); err != nil { t.Fatalf("run Egg runtime container: %v", err) }
	out, err := docker(ctx, "run", "--rm", "--network", "none", "--mount", "type=volume,src="+volume+",dst=/home/container", "ubuntu:24.04", "/bin/bash", "-c", "cat /home/container/proof.txt")
	if err != nil { t.Fatalf("read runtime output: %v", err) }
	if strings.TrimSpace(string(out)) != "server.jar" { t.Fatalf("runtime environment expansion failed: %q", string(out)) }
}

func TestSplitManagedPathRejectsTraversal(t *testing.T) {
	for _, value := range []string{"../etc/passwd", "/etc/passwd", "safe/../secret", "safe//file", "safe\\\\file", "."} {
		if _, err := splitManagedPath(value); err == nil { t.Fatalf("unsafe path accepted: %q", value) }
	}
	parts, err := splitManagedPath("worlds/test/server.properties")
	if err != nil || len(parts) != 3 { t.Fatalf("valid relative path rejected: %#v %v", parts, err) }
}

func TestOpenManagedDirectoryRejectsSymlinkTraversal(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil { t.Fatal(err) }
	fd, err := syscall.Open(root, syscall.O_RDONLY|syscall.O_DIRECTORY|syscall.O_CLOEXEC, 0)
	if err != nil { t.Fatal(err) }
	defer syscall.Close(fd)
	if _, err := openManagedDirectory(fd, []string{"escape"}); err == nil {
		t.Fatal("symlink traversal was accepted")
	}
}

func TestFileAgentDockerIntegration(t *testing.T) {
	if os.Getenv("ZY4_DOCKER_INTEGRATION") != "1" { t.Skip("Docker integration is enabled only in CI") }
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	defer cancel()
	if _, err := docker(ctx, "pull", "ubuntu:24.04"); err != nil { t.Fatalf("pull file-agent test image: %v", err) }
	id := time.Now().UnixNano()
	name := fmt.Sprintf("zy4-files-it-%d", id)
	volume := fmt.Sprintf("zy4-data-files-%d", id)
	if _, err := docker(ctx, "volume", "create", "--label", "zy4.nexus.managed=true", volume); err != nil { t.Fatalf("create file-agent test volume: %v", err) }
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_, _ = docker(cleanup, "rm", "-f", name)
		_, _ = docker(cleanup, "volume", "rm", volume)
	}()
	setup := "mkdir -p /home/container/real && printf file-agent-ok > /home/container/real/proof.txt && ln -s /etc /home/container/escape && tail -f /dev/null"
	if _, err := docker(ctx, "run", "-d", "--name", name, "--mount", "type=volume,src="+volume+",dst=/home/container", "alpine:3.21", "/bin/ash", "-c", setup); err != nil {
		t.Fatalf("start file-agent test container: %v", err)
	}
	binary := filepath.Join(t.TempDir(), "zy4-nexus-daemon")
	build := exec.CommandContext(ctx, "go", "build", "-o", binary, ".")
	build.Env = append(os.Environ(), "CGO_ENABLED=0")
	if output, err := build.CombinedOutput(); err != nil { t.Fatalf("build file-agent binary: %v: %s", err, output) }
	invoke := func(request fileAgentRequest) fileAgentResponse {
		t.Helper()
		agentPath := fmt.Sprintf("/tmp/.zy4-file-agent-%d", time.Now().UnixNano())
		if _, err := docker(ctx, "cp", binary, name+":"+agentPath); err != nil { t.Fatalf("copy file agent: %v", err) }
		payload, _ := json.Marshal(request)
		cmd := exec.CommandContext(ctx, "docker", "exec", "-i", name, agentPath, "--file-agent")
		cmd.Stdin = bytes.NewReader(payload)
		output, err := cmd.CombinedOutput()
		if err != nil { t.Fatalf("invoke file agent: %v: %s", err, output) }
		var response fileAgentResponse
		if err := json.Unmarshal(output, &response); err != nil { t.Fatalf("decode file agent response: %v: %s", err, output) }
		return response
	}
	listed := invoke(fileAgentRequest{Operation: "list", Path: ""})
	if !listed.OK { t.Fatalf("list volume failed: %s", listed.Error) }
	foundSymlink := false
	for _, entry := range listed.Entries { if entry.Name == "escape" && entry.Kind == "symlink" { foundSymlink = true } }
	if !foundSymlink { t.Fatal("file agent did not identify symlink entry") }
	read := invoke(fileAgentRequest{Operation: "read", Path: "real/proof.txt"})
	if !read.OK { t.Fatalf("read managed file failed: %s", read.Error) }
	decoded, err := base64.StdEncoding.DecodeString(read.ContentBase64)
	if err != nil || string(decoded) != "file-agent-ok" { t.Fatalf("unexpected file contents: %q (%v)", decoded, err) }
	blocked := invoke(fileAgentRequest{Operation: "read", Path: "escape/passwd"})
	if blocked.OK || !strings.Contains(blocked.Error, "symlink") { t.Fatalf("symlink escape was not blocked: %#v", blocked) }
}
