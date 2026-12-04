#!/usr/bin/env node
/* clio-mcp — serveur MCP (stdio) qui relie une IA à Clio. Lecture seule.
   stdout est réservé au protocole MCP : tout journal va sur stderr. */
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { ClientPont } from './pont.js';
import { creerServeur, VERSION } from './serveur.js';

const pont = new ClientPont();
const serveur = creerServeur(pont);
await serveur.connect(new StdioServerTransport());
console.error(`clio-mcp ${VERSION} prêt (lecture seule).`);
const fin = () => { pont.fermer(); process.exit(0); };
process.stdin.on('end', fin);
process.on('SIGTERM', fin);
