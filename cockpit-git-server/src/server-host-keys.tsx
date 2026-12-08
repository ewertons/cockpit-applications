import React, { useEffect, useState } from 'react';
import { Alert } from "@patternfly/react-core/dist/esm/components/Alert/index.js";
import { Card, CardBody, CardTitle } from "@patternfly/react-core/dist/esm/components/Card/index.js";
import { ClipboardCopy } from "@patternfly/react-core/dist/esm/components/ClipboardCopy/index.js";
import { FormGroup } from "@patternfly/react-core/dist/esm/components/Form/index.js";
import { Label } from "@patternfly/react-core/dist/esm/components/Label/index.js";
import { Spinner } from "@patternfly/react-core/dist/esm/components/Spinner/index.js";
import { TextInput } from "@patternfly/react-core/dist/esm/components/TextInput/index.js";

import cockpit from 'cockpit';

import {
    FALLBACK_HOST_KEY_PATHS,
    HostPublicKey,
    SshdHostKeySettings,
    isHostKeyOffered,
    knownHostsLine,
    parseHostPublicKey,
    parseSshdHostKeySettings,
    sortHostKeys,
    splitHostNames,
} from './host-keys.js';

const _ = cockpit.gettext;

/** Server host key with its SHA256 fingerprint. */
export interface ServerHostKey extends HostPublicKey {
    fingerprint: string;
}

/** Server host keys, ports and the source they were read from. */
export interface ServerHostKeys {
    keys: ServerHostKey[];
    ports: number[];
    /** False when sshd's effective configuration could not be read and defaults were assumed. */
    fromSshdConfiguration: boolean;
    loading: boolean;
}

async function readSshdHostKeySettings(): Promise<SshdHostKeySettings & { fromSshdConfiguration: boolean }> {
    try {
        const output = await cockpit.spawn(["/bin/sh", "-c", 'PATH="$PATH:/usr/sbin:/sbin"; exec sshd -T'],
                                           { superuser: "try", err: "ignore" });
        const settings = parseSshdHostKeySettings(output);
        if (settings.hostKeyPaths.length > 0)
            return { ...settings, fromSshdConfiguration: true };
    } catch {
        // Falls back to the default key paths and port below.
    }
    return { hostKeyPaths: FALLBACK_HOST_KEY_PATHS, ports: [], hostKeyAlgorithms: [], fromSshdConfiguration: false };
}

async function readPublicKeyFile(publicKeyPath: string): Promise<string> {
    const file = cockpit.file(publicKeyPath);
    try {
        return (await file.read()) || "";
    } catch {
        return "";
    } finally {
        file.close();
    }
}

async function readServerHostKey(privateKeyPath: string): Promise<ServerHostKey | null> {
    let key = parseHostPublicKey(await readPublicKeyFile(privateKeyPath + ".pub"));
    // The .pub file is optional for sshd; derive the public key from the private one.
    if (!key) {
        key = await cockpit.spawn(["ssh-keygen", "-y", "-f", privateKeyPath], { superuser: "try", err: "ignore" })
                .then(parseHostPublicKey)
                .catch(() => null);
    }
    if (!key)
        return null;
    const keygenProcess = cockpit.spawn(["ssh-keygen", "-lf", "-"], { err: "ignore" });
    keygenProcess.input(`${key.keyType} ${key.keyBlob}\n`);
    const fingerprint = await keygenProcess
            .then(output => output.trim().split(/\s+/)[1] ?? "")
            .catch(() => "");
    return { ...key, fingerprint };
}

/** Loads the public host keys sshd offers and the ports it listens on. */
export function useServerHostKeys(): ServerHostKeys {
    const [hostKeys, setHostKeys] = useState<ServerHostKeys>({ keys: [], ports: [], fromSshdConfiguration: false, loading: true });

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const settings = await readSshdHostKeySettings();
            const keys = (await Promise.all(settings.hostKeyPaths.map(readServerHostKey)))
                    .filter((key): key is ServerHostKey => key !== null && isHostKeyOffered(key.keyType, settings.hostKeyAlgorithms));
            if (!cancelled)
                setHostKeys({ keys: sortHostKeys(keys), ports: settings.ports, fromSshdConfiguration: settings.fromSshdConfiguration, loading: false });
        })();
        return () => { cancelled = true };
    }, []);

    return hostKeys;
}

interface ServerHostKeysCardProps {
    hostname: string;
    hostKeys: ServerHostKeys;
}

/** Shows known_hosts lines clients use to pin this server's host keys. */
export const ServerHostKeysCard = ({ hostname, hostKeys }: ServerHostKeysCardProps) => {
    const { keys, ports, fromSshdConfiguration, loading } = hostKeys;
    const [hostNamesText, setHostNamesText] = useState(hostname);

    useEffect(() => setHostNamesText(hostname), [hostname]);

    const hostNames = splitHostNames(hostNamesText);

    return (
        <Card style={{ marginBottom: "1rem" }}>
            <CardTitle>{_("Server host keys")}</CardTitle>
            <CardBody>
                <p style={{ marginBottom: "1rem" }}>
                    {_("Add a line to ~/.ssh/known_hosts on each client so it can verify this server without trusting the first connection.")}
                </p>
                {loading
                    ? <Spinner size="md" aria-label={_("Loading")} />
                    : (
                        <>
                            {!fromSshdConfiguration && (
                                <Alert variant="info" isInline title={_("sshd configuration could not be read; default host key paths and port 22 are assumed.")} style={{ marginBottom: "1rem" }} />
                            )}
                            <FormGroup label={_("Host names or addresses clients connect to")} fieldId="host-key-names">
                                <TextInput
                                    id="host-key-names"
                                    value={hostNamesText}
                                    onChange={(_event, value) => setHostNamesText(value)}
                                    placeholder="host, host.example.com, 192.0.2.10"
                                />
                            </FormGroup>
                            {keys.length === 0 && (
                                <Alert variant="warning" isInline title={_("No host public keys found.")} style={{ marginTop: "1rem" }} />
                            )}
                            {hostNames.length > 0 && keys.map((key, index) => (
                                <div key={key.keyBlob} style={{ marginTop: "1rem" }}>
                                    <Label color="blue" style={{ marginRight: "0.5rem" }}>{key.keyType}</Label>
                                    {index === 0 && <Label color="green" style={{ marginRight: "0.5rem" }}>{_("Preferred")}</Label>}
                                    <span className="key-fingerprint">{key.fingerprint}</span>
                                    <ClipboardCopy
                                        isReadOnly
                                        isCode
                                        hoverTip={_("Copy known_hosts line")}
                                        clickTip={_("Copied")}
                                        style={{ marginTop: "0.25rem" }}
                                    >
                                        {knownHostsLine(hostNames, ports, key)}
                                    </ClipboardCopy>
                                </div>
                            ))}
                        </>
                    )}
            </CardBody>
        </Card>
    );
};
