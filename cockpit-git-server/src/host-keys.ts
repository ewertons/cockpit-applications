/** Default SSH port; known_hosts entries for it use the bare host name. */
export const DEFAULT_SSH_PORT = 22;

/** Host key paths used when sshd's effective configuration cannot be read. */
export const FALLBACK_HOST_KEY_PATHS = [
    "/etc/ssh/ssh_host_ed25519_key",
    "/etc/ssh/ssh_host_ecdsa_key",
    "/etc/ssh/ssh_host_rsa_key",
];

/** Order in which key types are offered to clients; the first is preferred. */
const KEY_TYPE_PREFERENCE = ["ssh-ed25519", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521", "ssh-rsa"];

/** Host keys, listening ports and offered algorithms from "sshd -T" output. */
export interface SshdHostKeySettings {
    hostKeyPaths: string[];
    ports: number[];
    /** Effective HostKeyAlgorithms; empty when not reported. */
    hostKeyAlgorithms: string[];
}

/** Public part of a server host key. */
export interface HostPublicKey {
    keyType: string;
    keyBlob: string;
}

function parsePort(value: string): number | null {
    const port = Number(value);
    return /^\d+$/.test(value) && port > 0 && port < 65536 ? port : null;
}

function addUnique(ports: number[], port: number | null) {
    if (port !== null && !ports.includes(port))
        ports.push(port);
}

/**
 * Extracts host key paths, listening ports and host key algorithms from "sshd -T" output.
 * Ports come from "listenaddress" endpoints, which sshd binds, falling back to "port".
 * @param output Output of "sshd -T".
 * @return Settings in configuration order; empty lists when absent.
 */
export function parseSshdHostKeySettings(output: string): SshdHostKeySettings {
    const hostKeyPaths: string[] = [];
    const configuredPorts: number[] = [];
    const listenPorts: number[] = [];
    let hostKeyAlgorithms: string[] = [];
    for (const line of output.split("\n")) {
        const match = /^\s*(\S+)\s+(.*?)\s*$/.exec(line);
        if (!match)
            continue;
        const [, name, value] = match;
        switch (name.toLowerCase()) {
        case "hostkey":
            hostKeyPaths.push(value);
            break;
        case "port":
            addUnique(configuredPorts, parsePort(value));
            break;
        case "listenaddress": {
            // "<ipv4>:<port>" or "[<ipv6>]:<port>", optionally followed by " rdomain <name>".
            const endpoint = /:(\d+)(?:\s|$)/.exec(value);
            if (endpoint)
                addUnique(listenPorts, parsePort(endpoint[1]));
            break;
        }
        case "hostkeyalgorithms":
            hostKeyAlgorithms = value.split(",").filter(Boolean);
            break;
        }
    }
    return { hostKeyPaths, ports: listenPorts.length > 0 ? listenPorts : configuredPorts, hostKeyAlgorithms };
}

/**
 * Tells whether sshd offers a host key of the given type.
 * @param keyType Public key type, as in a ".pub" file.
 * @param hostKeyAlgorithms Effective HostKeyAlgorithms; empty means unknown, so every key is offered.
 * @return True when at least one allowed algorithm uses this key type.
 */
export function isHostKeyOffered(keyType: string, hostKeyAlgorithms: string[]): boolean {
    if (hostKeyAlgorithms.length === 0)
        return true;
    if (keyType === "ssh-rsa")
        return hostKeyAlgorithms.some(algorithm => ["ssh-rsa", "rsa-sha2-256", "rsa-sha2-512"].includes(algorithm));
    return hostKeyAlgorithms.includes(keyType);
}

/**
 * Parses the content of a host key ".pub" file.
 * @param content File content ("<type> <base64> [comment]").
 * @return The key, or null when the content is not a public key.
 */
export function parseHostPublicKey(content: string): HostPublicKey | null {
    const [keyType, keyBlob] = content.trim().split(/\s+/);
    if (!keyType || !keyBlob || !/^[a-z][a-z0-9@.-]*$/i.test(keyType) || !/^AAAA[A-Za-z0-9+/]*={0,2}$/.test(keyBlob))
        return null;
    return { keyType, keyBlob };
}

/**
 * Sorts keys so the preferred type comes first; unknown types keep their order at the end.
 * @param keys Keys to sort.
 * @return A new sorted array.
 */
export function sortHostKeys<T extends HostPublicKey>(keys: T[]): T[] {
    const rank = (key: T) => {
        const index = KEY_TYPE_PREFERENCE.indexOf(key.keyType);
        return index < 0 ? KEY_TYPE_PREFERENCE.length : index;
    };
    return [...keys].sort((first, second) => rank(first) - rank(second));
}

/**
 * Splits user input into host names or addresses valid in a known_hosts pattern.
 * @param text Names separated by commas or whitespace.
 * @return Unique names; invalid entries are dropped.
 */
export function splitHostNames(text: string): string[] {
    const names: string[] = [];
    for (const name of text.split(/[\s,]+/)) {
        if (/^[A-Za-z0-9._:-]+$/.test(name) && !names.includes(name))
            names.push(name);
    }
    return names;
}

/**
 * Builds the host pattern field of a known_hosts line.
 * @param names Host names or addresses clients connect to.
 * @param ports Ports sshd listens on; the default port is used when empty.
 * @return Comma separated pattern, using "[name]:port" for non-default ports.
 */
export function knownHostsPattern(names: string[], ports: number[]): string {
    const effectivePorts = ports.length > 0 ? ports : [DEFAULT_SSH_PORT];
    const patterns: string[] = [];
    for (const port of effectivePorts) {
        for (const name of names)
            patterns.push(port === DEFAULT_SSH_PORT ? name : `[${name}]:${port}`);
    }
    return patterns.join(",");
}

/**
 * Builds a known_hosts line.
 * @param names Host names or addresses clients connect to.
 * @param ports Ports sshd listens on.
 * @param key Server host key.
 * @return "<pattern> <type> <base64>".
 */
export function knownHostsLine(names: string[], ports: number[], key: HostPublicKey): string {
    return `${knownHostsPattern(names, ports)} ${key.keyType} ${key.keyBlob}`;
}
