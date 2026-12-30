package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func appendLine(path, line string) {
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	_, _ = f.WriteString(line)
	_ = f.Close()
}

func postHook(rigRun, name string, payload map[string]any) {
	port := os.Getenv("ORCA_AGENT_HOOK_PORT")
	if port == "" {
		return
	}
	body, err := json.Marshal(map[string]any{
		"paneKey":     os.Getenv("ORCA_PANE_KEY"),
		"launchToken": os.Getenv("ORCA_AGENT_LAUNCH_TOKEN"),
		"tabId":       os.Getenv("ORCA_TAB_ID"),
		"worktreeId":  os.Getenv("ORCA_WORKTREE_ID"),
		"env":         os.Getenv("ORCA_AGENT_HOOK_ENV"),
		"version":     os.Getenv("ORCA_AGENT_HOOK_VERSION"),
		"payload":     payload,
	})
	if err != nil {
		return
	}
	req, err := http.NewRequest("POST", fmt.Sprintf("http://127.0.0.1:%s/hook/%s", port, name), bytes.NewReader(body))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Orca-Agent-Hook-Token", os.Getenv("ORCA_AGENT_HOOK_TOKEN"))
	client := &http.Client{
		Timeout:   3 * time.Second,
		Transport: &http.Transport{Proxy: nil},
	}
	resp, err := client.Do(req)
	code := 0
	if err == nil {
		code = resp.StatusCode
		_ = resp.Body.Close()
	}
	appendLine(filepath.Join(rigRun, "hooks.log"), fmt.Sprintf("%d %s\n", code, name))
}

func canonicalAgent(base string) string {
	switch {
	case strings.HasPrefix(base, "opencode2"):
		return "opencode2"
	case strings.HasPrefix(base, "opencode"):
		return "opencode"
	case strings.HasPrefix(base, "devin"):
		return "devin"
	case strings.HasPrefix(base, "muse"):
		return "muse"
	case strings.HasPrefix(base, "codex"):
		return "codex"
	case strings.HasPrefix(base, "claude"):
		return "claude"
	default:
		return base
	}
}

func defaultSid(agent string) string {
	switch agent {
	case "opencode":
		return "ses_ca7888ffce2361de710c60f2bc"
	case "opencode2":
		return "ses_22222222222222222222222222"
	case "devin":
		return "d3011111-1111-4111-8111-111111111111"
	case "muse":
		return "f09f1ce1-826e-4aed-8f01-1efd6ca911b5"
	case "codex":
		return "c0de1111-1111-4111-8111-111111111111"
	case "claude":
		return "c1a0de11-1111-4111-8111-111111111111"
	default:
		return "f09f1ce1-826e-4aed-8f01-1efd6ca911b5"
	}
}

func argSessionId(args []string) string {
	for i := 0; i < len(args)-1; i++ {
		switch args[i] {
		case "--session", "--resume", "resume":
			if args[i+1] != "" && !strings.HasPrefix(args[i+1], "-") {
				return args[i+1]
			}
		}
	}
	return ""
}

func main() {
	exePath, err := os.Executable()
	if err != nil {
		exePath = os.Args[0]
	}
	if real, err := filepath.EvalSymlinks(exePath); err == nil {
		exePath = real
	}
	base := strings.ToLower(strings.TrimSuffix(filepath.Base(exePath), filepath.Ext(exePath)))
	agent := canonicalAgent(base)
	rigRun := filepath.Dir(filepath.Dir(exePath))

	paneFlag := ""
	if os.Getenv("ORCA_PANE_KEY") != "" {
		paneFlag = "yes"
	}
	acctFlag := ""
	if os.Getenv("XDG_DATA_HOME") != "" {
		acctFlag = "yes"
	}
	appendLine(filepath.Join(rigRun, "calls"), fmt.Sprintf("%s pane=%s acct=%s\n", base, paneFlag, acctFlag))

	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "--version", "-v", "-V":
			fmt.Println("1.0.0")
			return
		case "--help", "-h":
			fmt.Printf("usage: %s\n", base)
			return
		case "features":
			return
		}
	}
	if os.Getenv("ORCA_PANE_KEY") == "" {
		return
	}

	sid := argSessionId(os.Args[1:])
	if sid == "" {
		sid = defaultSid(agent)
	}

	home := os.Getenv("USERPROFILE")
	if home == "" {
		home = os.Getenv("HOME")
	}

	xdg := os.Getenv("XDG_DATA_HOME")
	xdgNorm := strings.ToLower(filepath.ToSlash(xdg))
	acct := "system"
	store := xdg
	switch agent {
	case "codex":
		acct = "default"
		store = os.Getenv("CODEX_HOME")
		if store == "" {
			store = filepath.Join(home, ".codex")
		}
	case "claude":
		acct = "default"
		store = os.Getenv("CLAUDE_CONFIG_DIR")
		if store == "" {
			store = filepath.Join(home, ".claude")
		}
	default:
		if strings.Contains(xdgNorm, "/aaaaaaaa-") {
			acct = "A"
		} else if strings.Contains(xdgNorm, "/bbbbbbbb-") {
			acct = "B"
		}
		if store == "" {
			store = filepath.Join(home, ".local", "share")
		}
	}
	_ = os.MkdirAll(store, 0o700)

	markerPath := filepath.Join(store, agent+"-"+sid)
	prior := "none"
	if raw, err := os.ReadFile(markerPath); err == nil {
		if trimmed := strings.TrimSpace(string(raw)); trimmed != "" {
			prior = trimmed
		}
	}

	_ = os.WriteFile(filepath.Join(rigRun, agent+".handle"), []byte(os.Getenv("ORCA_TERMINAL_HANDLE")), 0o600)

	rec, err := json.Marshal(map[string]any{
		"prior":     prior,
		"t":         time.Now().Unix(),
		"agent":     agent,
		"cmd":       base,
		"sid":       sid,
		"pane":      os.Getenv("ORCA_PANE_KEY"),
		"account":   acct,
		"leak":      os.Getenv("ORCA_DATA_ACCOUNT_ID"),
		"customEnv": os.Getenv("RIG_CUSTOM_ENV"),
		"proxy":     os.Getenv("HTTPS_PROXY"),
		"argc":      len(os.Args) - 1,
		"argv":      os.Args[1:],
		"pid":       os.Getpid(),
	})
	if err == nil {
		appendLine(filepath.Join(rigRun, "starts.jsonl"), string(rec)+"\n")
	}

	if agent == "opencode" && os.Getenv("RIG_OPENCODE_READY") == "1" {
		fmt.Print("\x1b[?1049h\x1b[?2004h\x1b[1;1Hbuild \u00b7 model\r\n\x1b[2;1H\u2579\x1b[?25h")
	}

	fmt.Printf("%s stand-in, account %s\n", base, acct)
	fmt.Printf("args: %s\n", strings.Join(os.Args[1:], " "))
	if prior != "none" {
		fmt.Printf("conversation found: %s\n", prior)
	} else {
		fmt.Println("new conversation")
	}
	_ = os.WriteFile(markerPath, []byte("blue\n"), 0o600)

	silentResume := os.Getenv("RIG_SILENT_RESUME") == "1" && prior != "none"
	switch {
	case strings.HasPrefix(agent, "opencode"):
		if silentResume {
			postHook(rigRun, agent, map[string]any{"hook_event_name": "SessionIdle", "sessionID": sid})
		} else {
			postHook(rigRun, agent, map[string]any{"hook_event_name": "SessionBusy", "sessionID": sid})
			postHook(rigRun, agent, map[string]any{"hook_event_name": "SessionIdle", "sessionID": sid})
		}
	case agent == "claude":
		src := "startup"
		if prior != "none" {
			src = "resume"
		}
		postHook(rigRun, "claude", map[string]any{"hook_event_name": "SessionStart", "source": src, "session_id": sid})
		postHook(rigRun, "claude", map[string]any{"hook_event_name": "UserPromptSubmit", "session_id": sid, "prompt": "remember blue"})
		postHook(rigRun, "claude", map[string]any{"hook_event_name": "Stop", "session_id": sid})
	default:
		if silentResume {
			postHook(rigRun, agent, map[string]any{"hook_event_name": "Stop", "session_id": sid})
		} else {
			postHook(rigRun, agent, map[string]any{"hook_event_name": "UserPromptSubmit", "session_id": sid, "prompt": "remember blue"})
			postHook(rigRun, agent, map[string]any{"hook_event_name": "Stop", "session_id": sid})
		}
	}

	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		fmt.Printf("pong %s\n", strings.TrimRight(scanner.Text(), "\r"))
	}
}
