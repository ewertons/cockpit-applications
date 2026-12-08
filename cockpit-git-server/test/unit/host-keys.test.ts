import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    isHostKeyOffered,
    knownHostsLine,
    knownHostsPattern,
    parseHostPublicKey,
    parseSshdHostKeySettings,
    sortHostKeys,
    splitHostNames,
} from "../../src/host-keys.ts";

const ED25519_KEY = { keyType: "ssh-ed25519", keyBlob: "AAAAC3NzaC1lZDI1NTE5AAAAIExample" };

describe("parseSshdHostKeySettings", () => {
    test("collects host keys in order, unique ports and host key algorithms", () => {
        const output = "port 22\nport 2222\nport 22\nhostkey /etc/ssh/ssh_host_rsa_key\nhostkey /etc/ssh/ssh_host_ed25519_key\npermittty yes\nhostkeyalgorithms ssh-ed25519,rsa-sha2-512\n";
        assert.deepEqual(parseSshdHostKeySettings(output), {
            hostKeyPaths: ["/etc/ssh/ssh_host_rsa_key", "/etc/ssh/ssh_host_ed25519_key"],
            ports: [22, 2222],
            hostKeyAlgorithms: ["ssh-ed25519", "rsa-sha2-512"],
        });
    });

    test("keeps spaces in host key paths", () => {
        assert.deepEqual(parseSshdHostKeySettings("hostkey /etc/ssh/host keys/server_ed25519\n").hostKeyPaths,
                         ["/etc/ssh/host keys/server_ed25519"]);
    });

    test("prefers listen address ports over the port setting", () => {
        const output = "port 22\nlistenaddress 0.0.0.0:2222\nlistenaddress [::]:2222 rdomain blue\nlistenaddress [fe80::1]:2200\n";
        assert.deepEqual(parseSshdHostKeySettings(output).ports, [2222, 2200]);
    });

    test("ignores invalid ports and empty values", () => {
        assert.deepEqual(parseSshdHostKeySettings("port 0\nport 70000\nport abc\nhostkey\n"), { hostKeyPaths: [], ports: [], hostKeyAlgorithms: [] });
    });
});

describe("isHostKeyOffered", () => {
    test("offers every key when algorithms are unknown", () => {
        assert.equal(isHostKeyOffered("ssh-ed25519", []), true);
    });

    test("matches key types to allowed algorithms, including RSA SHA-2", () => {
        const algorithms = ["rsa-sha2-512", "rsa-sha2-256"];
        assert.equal(isHostKeyOffered("ssh-ed25519", algorithms), false);
        assert.equal(isHostKeyOffered("ssh-rsa", algorithms), true);
        assert.equal(isHostKeyOffered("ssh-rsa", ["ssh-ed25519"]), false);
        assert.equal(isHostKeyOffered("ecdsa-sha2-nistp256", ["ecdsa-sha2-nistp256"]), true);
    });
});

describe("parseHostPublicKey", () => {
    test("drops the comment", () => {
        assert.deepEqual(parseHostPublicKey(`${ED25519_KEY.keyType} ${ED25519_KEY.keyBlob} root@conejo\n`), ED25519_KEY);
    });

    test("rejects content that is not a public key", () => {
        assert.equal(parseHostPublicKey(""), null);
        assert.equal(parseHostPublicKey("-----BEGIN OPENSSH PRIVATE KEY-----"), null);
        assert.equal(parseHostPublicKey("ssh-ed25519 not'base64"), null);
    });
});

describe("sortHostKeys", () => {
    test("puts ed25519 first and unknown types last", () => {
        const keys = [
            { keyType: "x-unknown", keyBlob: "AAAA" },
            { keyType: "ssh-rsa", keyBlob: "AAAB" },
            ED25519_KEY,
            { keyType: "ecdsa-sha2-nistp256", keyBlob: "AAAC" },
        ];
        assert.deepEqual(sortHostKeys(keys).map(key => key.keyType), ["ssh-ed25519", "ecdsa-sha2-nistp256", "ssh-rsa", "x-unknown"]);
    });
});

describe("splitHostNames", () => {
    test("splits on commas and spaces, dropping duplicates and invalid names", () => {
        assert.deepEqual(splitHostNames(" conejo, conejo.lan 192.168.1.5,,conejo [bad] a'b fe80::1"),
                         ["conejo", "conejo.lan", "192.168.1.5", "fe80::1"]);
    });
});

describe("knownHostsPattern", () => {
    test("uses bare names for the default or unknown port", () => {
        assert.equal(knownHostsPattern(["conejo", "192.168.1.5"], []), "conejo,192.168.1.5");
        assert.equal(knownHostsPattern(["conejo"], [22]), "conejo");
    });

    test("brackets names for non-default ports", () => {
        assert.equal(knownHostsPattern(["conejo"], [2222]), "[conejo]:2222");
        assert.equal(knownHostsPattern(["conejo", "fe80::1"], [22, 2222]), "conejo,fe80::1,[conejo]:2222,[fe80::1]:2222");
    });
});

describe("knownHostsLine", () => {
    test("matches the format of ssh_host_*_key.pub without comment", () => {
        assert.equal(knownHostsLine(["conejo"], [22], ED25519_KEY), `conejo ${ED25519_KEY.keyType} ${ED25519_KEY.keyBlob}`);
    });
});
