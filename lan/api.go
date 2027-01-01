package main

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"os"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

type session struct {
	ID, Title, Digest string
	Created, Expires  int64
}
type change struct {
	At    int64           `json:"at"`
	By    string          `json:"by"`
	Value json.RawMessage `json:"value"`
}
type item struct {
	Seq  int64
	Cell change
}
type account struct {
	UID, User, Salt, Verifier, Rescue string
	Devices                           []session
	Run                               json.RawMessage
	Rev, Updated, Cursor              int64
	Owner, Opid                       string
	Records                           map[string]item
}
type api struct {
	mu       sync.Mutex
	path     string
	data     account
	changed  chan struct{}
	minute   int64
	attempts int
	pending  chan struct{}
}
type input struct {
	Op, User, Title, Secret, Code, Next, Device string
	Watch                                       bool
	Rev, Cursor                                 int64
	Records                                     map[string]change
	Mutation                                    *struct {
		ID   string
		Base int64
		Run  json.RawMessage
	}
}

var username = regexp.MustCompile(`^[a-z0-9_\-一-鿿㐀-䶿]{3,32}$`)
var id = regexp.MustCompile(`^[0-9a-f]{32}$`)
var proof = regexp.MustCompile(`^[0-9a-f]{64}$`)

func now() int64             { return time.Now().UnixMilli() }
func random(n int) string    { raw := make([]byte, n); rand.Read(raw); return hex.EncodeToString(raw) }
func digest(s string) string { sum := sha256.Sum256([]byte(s)); return hex.EncodeToString(sum[:]) }
func equal(a, b string) bool { return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1 }
func verifier(secret, salt string) string {
	key, err := pbkdf2.Key(sha256.New, secret, []byte(salt), 100000, 32)
	if err != nil {
		panic(err)
	}
	return hex.EncodeToString(key)
}
func load(path string) (*api, error) {
	s := &api{path: path, changed: make(chan struct{}), pending: make(chan struct{}, 36)}
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil || len(raw) > 12<<20 || json.Unmarshal(raw, &s.data) != nil ||
		(s.data.User != "" && (!id.MatchString(s.data.UID) || !proof.MatchString(s.data.Verifier) || s.data.Records == nil)) {
		return nil, errors.New("invalid account storage")
	}
	return s, nil
}
func (s *api) commit(data account) bool {
	raw, err := json.Marshal(data)
	if err != nil || len(raw) > 12<<20 || atomic(s.path, raw) != nil {
		return false
	}
	s.data = data
	close(s.changed)
	s.changed = make(chan struct{})
	return true
}
func reply(w http.ResponseWriter, status int, value obj) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	value["now"] = now()
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func problem(w http.ResponseWriter, status int, code string) { reply(w, status, obj{"error": code}) }

func (s *api) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if r.Method != "POST" || r.URL.Path != "/api/v1" || r.URL.RawQuery != "" || kind != "application/json" ||
		r.Header.Get("Origin") != "" || r.TLS == nil {
		problem(w, 400, "invalid")
		return
	}
	select {
	case s.pending <- struct{}{}:
		defer func() { <-s.pending }()
	default:
		problem(w, 429, "slow")
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var body input
	if err != nil || json.Unmarshal(data, &body) != nil {
		problem(w, 400, "invalid")
		return
	}
	start := now()
	s.mu.Lock()
	defer s.mu.Unlock()
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	if body.Op == "register" || body.Op == "recover" || body.Op == "login" {
		if body.Op != "login" && ip != "127.0.0.1" {
			problem(w, 403, "host_only")
			return
		}
		s.login(w, body)
		return
	}
	token := r.Header.Get("X-Countdown-Session")
	if !proof.MatchString(token) {
		problem(w, 401, "expired")
		return
	}
	for {
		me := s.authenticate(token)
		if me == nil {
			problem(w, 401, "expired")
			return
		}
		if body.Op != "sync" {
			s.manage(w, body, *me)
			return
		}
		if body.Watch && body.Mutation == nil && len(body.Records) == 0 && s.data.Rev == body.Rev && s.data.Cursor == body.Cursor {
			wait := s.changed
			s.mu.Unlock()
			select {
			case <-wait:
			case <-r.Context().Done():
			case <-time.After(10 * time.Second):
			}
			s.mu.Lock()
			if r.Context().Err() != nil {
				return
			}
			body.Watch = false
			continue
		}
		s.exchange(w, body, start, *me)
		return
	}
}

func (s *api) authenticate(token string) *session {
	key := digest(token)
	for i := range s.data.Devices {
		d := &s.data.Devices[i]
		if d.Expires > now() && equal(key, d.Digest) {
			return d
		}
	}
	return nil
}
func (s *api) allowed() bool {
	minute := now() / 60000
	if minute != s.minute {
		s.attempts = 0
		s.minute = minute
	}
	s.attempts++
	return s.attempts <= 16
}
func (s *api) login(w http.ResponseWriter, b input) {
	if !s.allowed() {
		problem(w, 429, "slow")
		return
	}
	if !proof.MatchString(b.Secret) || !username.MatchString(b.User) || (b.Title != "Windows" && b.Title != "Android" && b.Title != "macOS") {
		problem(w, 400, "invalid")
		return
	}
	a := s.data
	code := ""
	switch b.Op {
	case "register":
		if a.User != "" {
			problem(w, 409, "host_exists")
			return
		}
		a = account{User: b.User, UID: random(16), Records: map[string]item{}}
	case "recover":
		key := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(b.Code), "-", ""))
		if a.User != b.User || !id.MatchString(key) || !equal(a.Rescue, digest(key)) {
			problem(w, 403, "recovery")
			return
		}
		a.Devices = nil
	case "login":
		known := verifier(b.Secret, a.Salt)
		if !equal(a.Verifier, known) || a.User != b.User {
			problem(w, 403, "credentials")
			return
		}
	}
	if b.Op != "login" {
		a.Salt = random(16)
		a.Verifier = verifier(b.Secret, a.Salt)
		code = random(16)
		a.Rescue = digest(code)
	}
	token := random(32)
	mine := session{random(16), b.Title, digest(token), now(), now() + 90*86400000}
	devices := []session{mine}
	for _, d := range a.Devices {
		if len(devices) < 12 && d.Expires > now() {
			devices = append(devices, d)
		}
	}
	a.Devices = devices
	if !s.commit(a) {
		problem(w, 503, "unavailable")
		return
	}
	reply(w, 200, obj{"token": token, "uid": a.UID, "device": mine.ID, "user": a.User, "rescue": code, "expires": mine.Expires})
}

func (s *api) manage(w http.ResponseWriter, b input, me session) {
	a := s.data
	result := obj{"success": true}
	switch b.Op {
	case "devices":
		list := []obj{}
		for _, d := range a.Devices {
			if d.Expires > now() {
				list = append(list, obj{"id": d.ID, "title": d.Title, "created": d.Created, "expires": d.Expires})
			}
		}
		reply(w, 200, obj{"device": me.ID, "devices": list})
		return
	case "revoke", "logout":
		if b.Op == "logout" {
			b.Device = me.ID
		} else if b.Device == me.ID || !id.MatchString(b.Device) {
			problem(w, 400, "invalid")
			return
		}
		a.Devices = nil
		for _, d := range s.data.Devices {
			if d.ID != b.Device {
				a.Devices = append(a.Devices, d)
			}
		}
	case "password", "delete":
		if !s.allowed() {
			problem(w, 429, "slow")
			return
		}
		if !proof.MatchString(b.Secret) || !equal(a.Verifier, verifier(b.Secret, a.Salt)) {
			problem(w, 403, "credentials")
			return
		}
		if b.Op == "delete" {
			a = account{}
		} else {
			if !proof.MatchString(b.Next) || equal(b.Secret, b.Next) {
				problem(w, 400, "same_password")
				return
			}
			code := random(16)
			result["rescue"] = code
			a.Rescue = digest(code)
			a.Salt = random(16)
			a.Verifier = verifier(b.Next, a.Salt)
			a.Devices = []session{me}
		}
	default:
		problem(w, 400, "invalid")
		return
	}
	if !s.commit(a) {
		problem(w, 503, "unavailable")
		return
	}
	reply(w, 200, result)
}

func (s *api) exchange(w http.ResponseWriter, b input, start int64, me session) {
	a := s.data
	if b.Rev < -1 || b.Cursor < 0 || b.Cursor > a.Cursor || len(b.Records) > 64 {
		problem(w, 400, "invalid")
		return
	}
	changed, conflict := false, false
	if m := b.Mutation; m != nil {
		if !id.MatchString(m.ID) || m.Base < 0 || !validRun(m.Run) {
			problem(w, 400, "invalid")
			return
		}
		if a.Opid != m.ID {
			if a.Rev != m.Base {
				conflict = true
			} else {
				a.Rev++
				a.Owner = me.Title
				a.Opid = m.ID
				a.Run = m.Run
				a.Updated = now()
				changed = true
			}
		}
	}
	copied := false
	for name, c := range b.Records {
		if !validChange(name, c) {
			problem(w, 400, "records")
			return
		}
		old := a.Records[name].Cell
		if c.At < old.At || c.At == old.At && c.By <= old.By {
			continue
		}
		if !copied {
			a.Records = make(map[string]item, len(s.data.Records))
			for k, v := range s.data.Records {
				a.Records[k] = v
			}
			copied = true
		}
		a.Cursor++
		a.Records[name] = item{a.Cursor, c}
		changed = true
	}
	if changed && !s.commit(a) {
		problem(w, 503, "unavailable")
		return
	}
	out := map[string]change{}
	pos := b.Cursor
	if pos < a.Cursor {
		keys := []string{}
		for k, value := range a.Records {
			if value.Seq > pos {
				keys = append(keys, k)
			}
		}
		sort.Slice(keys, func(i, j int) bool { return a.Records[keys[i]].Seq < a.Records[keys[j]].Seq })
		for i, k := range keys {
			if i >= 96 {
				break
			}
			out[k] = a.Records[k].Cell
			pos = a.Records[k].Seq
		}
	}
	result := obj{"uid": a.UID, "rev": a.Rev, "owner": a.Owner, "opid": a.Opid, "updated": a.Updated,
		"cursor": pos, "more": pos < a.Cursor, "records": out, "conflict": conflict, "elapsed": now() - start}
	if a.Rev != b.Rev {
		result["run"] = a.Run
	}
	reply(w, 200, result)
}
