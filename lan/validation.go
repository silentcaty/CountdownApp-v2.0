package main

import (
	"encoding/json"
	"math"
	"strings"
	"unicode/utf16"
)

// Enforce the same bounds as the clients before a local change can reach peers.
func str(x any) string { v, _ := x.(string); return v }
func flag(x any) bool  { _, ok := x.(bool); return ok }
func integer(x any, lo, hi int64) bool {
	n, ok := x.(float64)
	return ok && n == math.Trunc(n) && n >= float64(lo) && n <= float64(hi)
}
func number(x any) int64 { n, _ := x.(float64); return int64(n) }
func text(x any, maximum int) bool {
	s, ok := x.(string)
	if !ok || len(utf16.Encode([]rune(s))) > maximum {
		return false
	}
	for _, r := range s {
		if r < 32 || r == 127 {
			return false
		}
	}
	return true
}
func one(x any, options ...string) bool {
	for _, opt := range options {
		if x == opt {
			return true
		}
	}
	return false
}
func plan(x any) bool {
	p, ok := x.(map[string]any)
	if !ok || !text(p["name"], 24) || strings.TrimSpace(str(p["name"])) == "" || !one(p["mode"], "random", "fixed", "none") ||
		!integer(p["total"], 1, 86400) || !integer(p["min"], 1, 86400) || !integer(p["max"], 1, 86400) ||
		!integer(p["rest"], 1, 3600) || !integer(p["finish"], 0, 7200) {
		return false
	}
	total, minimum := number(p["total"]), number(p["min"])
	return p["mode"] == "none" || minimum < total && (p["mode"] != "random" || minimum <= number(p["max"])) && total <= 500*(minimum+number(p["rest"]))
}
func validRun(raw json.RawMessage) bool {
	if string(raw) == "null" {
		return true
	}
	var r obj
	if len(raw) > 48000 || json.Unmarshal(raw, &r) != nil || !plan(r["plan"]) || !id.MatchString(str(r["id"])) ||
		!text(r["task"], 80) || !flag(r["paused"]) || !integer(r["anchor"], 1, 1e14) || !integer(r["started"], 1, 1e14) {
		return false
	}
	p := r["plan"].(obj)
	total := number(p["total"]) * 1000
	breaks, ok := r["breaks"].([]any)
	if !ok || len(breaks) > 501 || !integer(r["offset"], 0, total+number(p["finish"])*1000) {
		return false
	}
	var prev int64
	for _, x := range breaks {
		b, ok := x.(obj)
		if !ok || !integer(b["start"], prev+1, total-1) || !integer(b["end"], number(b["start"]), total) {
			return false
		}
		prev = number(b["end"])
	}
	return true
}

func validChange(k string, c change) bool {
	if len(k) < 3 || len(k) > 34 || c.At < 0 || c.At > now()+366*86400000 || !id.MatchString(c.By) || len(c.Value) > 1980 {
		return false
	}
	var x any
	if json.Unmarshal(c.Value, &x) != nil {
		return false
	}
	name := k[2:]
	switch k[:2] {
	case "s:":
		switch name {
		case "selected":
			return id.MatchString(str(x)) || one(x, "classic", "pomodoro", "deep")
		case "goal":
			return integer(x, 1, 1440)
		case "volume":
			return integer(x, 0, 100)
		case "muted", "scene":
			return flag(x)
		case "alerts":
			return one(x, "screen", "window", "quiet")
		case "theme":
			return one(x, "light", "dark", "system")
		case "sound":
			return one(x, "1", "2", "3", "4", "bowl", "wood", "glass", "pluck", "pulse", "chirp", "ping", "lift")
		}
	case "p:":
		return (id.MatchString(name) && (x == nil || plan(x))) || one(name, "classic", "pomodoro", "deep") && plan(x)
	case "h:":
		if !id.MatchString(name) {
			return false
		}
		if x == nil {
			return true
		}
		e, ok := x.(obj)
		return ok && integer(e["start"], 0, 1e14) && integer(e["end"], number(e["start"]), 1e14) &&
			text(e["name"], 24) && text(e["task"], 80) && integer(e["focus"], 0, 86400) && integer(e["rests"], 0, 501) && flag(e["completed"])
	}
	return false
}
