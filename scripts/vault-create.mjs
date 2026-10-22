// Builds the throwaway template vault in dev/testvault with a few sample notes.
// Cross-platform: Node only. Never touches a real vault.
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const vault = join(root, 'dev', 'testvault');

if (existsSync(vault)) rmSync(vault, { recursive: true, force: true });
mkdirSync(join(vault, '.obsidian', 'plugins', 'type-to-remember'), { recursive: true });
mkdirSync(join(vault, 'Notes'), { recursive: true });

writeFileSync(join(vault, '.obsidian', 'community-plugins.json'), JSON.stringify(['type-to-remember']));
writeFileSync(join(vault, '.obsidian', 'app.json'), JSON.stringify({ alwaysUpdateLinks: true }));

const tcp = `---
type-to-remember: true
---
# Networking

## TCP

TCP is a **connection-oriented** protocol. It uses a three-way handshake: SYN, SYN-ACK, then ACK, so both sides agree on initial sequence numbers before any data flows. See [[UDP|the other protocol]] for contrast.

- Reliable delivery through acknowledgements
- Ordered delivery through sequence numbers
- Congestion control to protect the network

## UDP

UDP is connectionless and has no handshake, no ordering and no retransmission, which makes it fast and light. It suits DNS lookups, video calls and games where a late packet is worse than a lost one.
`;
writeFileSync(join(vault, 'Notes', 'Networking.md'), tcp);
writeFileSync(join(vault, 'Notes', 'Short.md'), '# Tiny\n\nToo short to practise.\n');
console.log(`Template vault ready: ${vault}`);
