/* Le serveur MCP de Clio, sans transport : index.ts le branche sur stdio. */
import { McpServer } from '@modelcontextprotocol/server';
import { ClientPont } from './pont.js';
import { OUTILS, INSTRUCTIONS } from './outils.js';

export const VERSION = '0.1.0';

export function creerServeur(pont = new ClientPont()) {
  const serveur = new McpServer({ name: 'clio', version: VERSION }, { instructions: INSTRUCTIONS });
  for (const o of OUTILS) {
    serveur.registerTool(o.nom, {
      title: o.titre,
      description: o.description,
      inputSchema: o.schema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    }, async (args: Record<string, unknown>) => {
      const r = await pont.appeler(o.nom, args ?? {});
      if (!r.ok) return { isError: true, content: [{ type: 'text' as const, text: `${r.code} : ${r.message}` }] };
      return { content: [{ type: 'text' as const, text: JSON.stringify(r) }] };
    });
  }
  return serveur;
}

