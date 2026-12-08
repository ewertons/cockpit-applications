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

/** Host key and listening ports from "sshd -T" output. */
export interface SshdHostKeySettings {
    hostKeyPaths: string[];
    ports: number[];
}

/** Public part of a server host key. */
export interface HostPublicKey {
    keyType: string;
    keyBlob: string;
}

/**
 * Extracts "hostkey" paths and "port" numbers from "sshd -T" output.
 * @param output Output of "sshd -T".
 * @return Paths in configuration order and unique ports; empty lists when absent.
 */
export function parseSshdHostKeySettings(output: string): SshdHostKeySettings {
    const hostKeyPaths: string[] = [];
    const ports: number[] = [];
    for (const line of output.split("\n")) {
        const [name, value] = line.trim().split(/\s+/);
        if (!value)
            continue;
        if (name.toLowerCase() === "hostkey") {
            hostKeyPaths.push(value);
        } else if (name.toLowerCase() === "port") {
            const port = Number(value);
            if (Number.isInteger(port) && port > 0 && port < 65536 && !ports.includes(port))
                ports.push(port);
        }
    }
    return { hostKeyPaths, ports };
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
