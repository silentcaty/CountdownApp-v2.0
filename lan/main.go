// Countdown Local is launched only by the desktop owner's explicit LAN action.
// The child receives commands on stdin. No login token appears in process arguments.
// In serving mode EOF closes the listeners, even if the desktop crashes.
package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const port = "46435"
const maxBody = 192 << 10

type obj = map[string]any
type network struct {
	IP     string `json:"ip"`
	Name   string `json:"name"`
	subnet *net.IPNet
}

func local(address string) bool {
	ip := net.ParseIP(address)
	return ip != nil && ip.To4() != nil && address == ip.String() && ip.IsPrivate()
}

func interfaces() []network {
	result := []network{}
	all, _ := net.Interfaces()
	for _, dev := range all {
		if dev.Flags&net.FlagUp == 0 || dev.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 {
			continue
		}
		addresses, _ := dev.Addrs()
		for _, address := range addresses {
			subnet, ok := address.(*net.IPNet)
			if !ok || !local(subnet.IP.String()) {
				continue
			}
			result = append(result, network{subnet.IP.String(), dev.Name, subnet})
		}
	}
	sort.SliceStable(result, func(i, j int) bool {
		return strings.HasPrefix(result[i].IP, "192.168.") && !strings.HasPrefix(result[j].IP, "192.168.")
	})
	return result
}

func send(data obj)    { _ = json.NewEncoder(os.Stdout).Encode(data) }
func fail(code string) { send(obj{"error": code}); os.Exit(1) }

func main() {
	if len(os.Args) < 2 {
		fail("command")
	}
	switch os.Args[1] {
	case "interfaces":
		send(obj{"interfaces": interfaces()})
	case "serve", "test-loopback":
		if len(os.Args) != 4 || !filepath.IsAbs(os.Args[2]) {
			fail("directory")
		}
		start(os.Args[2], os.Args[3], os.Args[1] == "test-loopback")
	case "client":
		var input struct {
			URL, Cert, Token, Body string
			Probe                  bool
		}
		if json.NewDecoder(io.LimitReader(os.Stdin, 2<<20)).Decode(&input) != nil {
			fail("input")
		}
		u, err := url.Parse(input.URL)
		if err != nil || (!local(u.Hostname()) && u.Hostname() != "127.0.0.1") || input.URL != "https://"+u.Hostname()+":"+port+"/" {
			fail("address")
		}
		if input.Probe {
			probe(u.Host)
			return
		}
		client(u, input.Cert, input.Token, input.Body)
	default:
		fail("command")
	}
}

// Discovery deliberately completes no application request. The public certificate
// from a failed untrusted handshake is shown to the user for out-of-band comparison.
func probe(address string) {
	conn, err := tls.DialWithDialer(&net.Dialer{Timeout: 5 * time.Second}, "tcp4", address, &tls.Config{MinVersion: tls.VersionTLS12})
	var leaf *x509.Certificate
	if conn != nil {
		defer conn.Close()
		leaf = conn.ConnectionState().PeerCertificates[0]
	} else {
		var verify *tls.CertificateVerificationError
		if !errors.As(err, &verify) || len(verify.UnverifiedCertificates) == 0 {
			fail("unreachable")
		}
		leaf = verify.UnverifiedCertificates[0]
	}
	host, _, _ := net.SplitHostPort(address)
	if leaf.Subject.CommonName != "Countdown Local" || leaf.VerifyHostname(host) != nil || len(leaf.Raw) > 4096 {
		fail("peer")
	}
	send(obj{"cert": base64.StdEncoding.EncodeToString(leaf.Raw)})
}

func client(u *url.URL, cert, token, body string) {
	raw, err := base64.StdEncoding.DecodeString(cert)
	if err != nil || len(raw) > 4096 || len(body) > maxBody {
		fail("peer")
	}
	leaf, err := x509.ParseCertificate(raw)
	if err != nil || leaf.IsCA || leaf.VerifyHostname(u.Hostname()) != nil || leaf.Subject.CommonName != "Countdown Local" {
		fail("peer")
	}
	pool := x509.NewCertPool()
	pool.AddCert(leaf)
	config := &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: pool, VerifyConnection: func(state tls.ConnectionState) error {
		if len(state.PeerCertificates) != 1 || !bytes.Equal(state.PeerCertificates[0].Raw, raw) {
			return errors.New("unknown host")
		}
		return nil
	}}
	c := &http.Client{Transport: &http.Transport{TLSClientConfig: config, DisableKeepAlives: true,
		DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext, TLSHandshakeTimeout: 5 * time.Second},
		Timeout: 22 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequest(http.MethodPost, u.String()+"api/v1", strings.NewReader(body))
	if err != nil {
		fail("address")
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("X-Countdown-Session", token)
	}
	res, err := c.Do(req)
	if err != nil {
		fail("unreachable")
	}
	defer res.Body.Close()
	reply, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil || !json.Valid(reply) {
		fail("response")
	}
	send(obj{"status": res.StatusCode, "body": string(reply)})
}

func atomic(path string, data []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".writing-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(file.Name(), path)
}

func identity(path, ip string) (tls.Certificate, error) {
	var pair struct{ Cert, Private []byte }
	if data, err := os.ReadFile(path); err == nil && json.Unmarshal(data, &pair) == nil {
		leaf, e1 := x509.ParseCertificate(pair.Cert)
		key, e2 := x509.ParseECPrivateKey(pair.Private)
		if e1 == nil && e2 == nil && leaf.VerifyHostname(ip) == nil && leaf.NotAfter.After(time.Now().Add(7*24*time.Hour)) &&
			key.PublicKey.Equal(leaf.PublicKey) {
			return tls.Certificate{Certificate: [][]byte{pair.Cert}, PrivateKey: key}, nil
		}
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 127))
	if err != nil {
		return tls.Certificate{}, err
	}
	t := &x509.Certificate{SerialNumber: serial, Subject: pkix.Name{CommonName: "Countdown Local"},
		NotBefore: time.Now().Add(-24 * time.Hour), NotAfter: time.Now().AddDate(2, 0, 0),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true, IPAddresses: []net.IP{net.ParseIP("127.0.0.1"), net.ParseIP(ip)}}
	pair.Cert, err = x509.CreateCertificate(rand.Reader, t, t, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, err
	}
	pair.Private, err = x509.MarshalECPrivateKey(key)
	if err != nil {
		return tls.Certificate{}, err
	}
	data, err := json.Marshal(pair)
	if err != nil {
		return tls.Certificate{}, err
	}
	return tls.Certificate{Certificate: [][]byte{pair.Cert}, PrivateKey: key}, atomic(path, data)
}

func start(dir, ip string, loopback bool) {
	var selected *net.IPNet
	for _, n := range interfaces() {
		if n.IP == ip {
			selected = n.subnet
		}
	}
	if loopback {
		ip = "10.0.2.2"
	} else if selected == nil {
		fail("network")
	}
	if os.MkdirAll(dir, 0700) != nil {
		fail("directory")
	}
	localListener, err := net.Listen("tcp4", "127.0.0.1:"+port)
	if err != nil {
		fail("port")
	}
	defer localListener.Close()
	identity, err := identity(filepath.Join(dir, "identity.json"), ip)
	if err != nil {
		fail("identity")
	}
	state, err := load(filepath.Join(dir, "account.json"))
	if err != nil {
		fail("database")
	}
	server := &http.Server{Handler: state, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 8 * time.Second,
		WriteTimeout: 20 * time.Second, IdleTimeout: 24 * time.Second, MaxHeaderBytes: 8192, ErrorLog: log.New(io.Discard, "", 0),
		TLSConfig: &tls.Config{Certificates: []tls.Certificate{identity}, MinVersion: tls.VersionTLS12}}
	if !loopback {
		networkListener, err := net.Listen("tcp4", net.JoinHostPort(ip, port))
		if err != nil {
			fail("port")
		}
		defer networkListener.Close()
		go server.ServeTLS(subnetOnly{networkListener, selected}, "", "")
	}
	go server.ServeTLS(localListener, "", "")
	send(obj{"cert": base64.StdEncoding.EncodeToString(identity.Certificate[0]), "ip": ip, "registered": state.data.User != ""})
	var stop [1]byte
	_, _ = os.Stdin.Read(stop[:])
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_ = server.Shutdown(ctx)
}

type subnetOnly struct {
	net.Listener
	subnet *net.IPNet
}

func (s subnetOnly) Accept() (net.Conn, error) {
	for {
		c, err := s.Listener.Accept()
		if err != nil {
			return nil, err
		}
		addr, ok := c.RemoteAddr().(*net.TCPAddr)
		if ok && addr.IP.IsPrivate() && s.subnet.Contains(addr.IP) {
			return c, nil
		}
		c.Close()
	}
}
