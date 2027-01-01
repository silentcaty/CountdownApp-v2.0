#!/usr/bin/env bash
# A separate executable uses the production client with a process-local, short-lived trust anchor.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
sandbox="$(mktemp -d "$PWD/build/gateway.XXXXXXXX")"
swiftc -swift-version 5 -framework AppKit -framework Security macos/Storage.swift tests/GatewayTest.swift -o "$sandbox/GatewayTest"
cp tests/gateway-fixture.py "$sandbox/"
cd "$sandbox"
openssl req -x509 -newkey rsa:2048 -nodes -keyout test.key -out test.pem -days 1 \
    -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" -addext "extendedKeyUsage=serverAuth"
openssl x509 -in test.pem -outform der -out test.der
python3 -u gateway-fixture.py
