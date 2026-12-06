/** The MCP endpoint, i.e. the only audience (RFC 8707 resource) tokens are issued for. */
export const mcpResourceUrl = (publicUrl: string): string => `${publicUrl}/mcp`;

/** The canonical resource when `value` names it (a trailing slash is tolerated), else null. */
export function canonicalResource(publicUrl: string, value: string): string | null {
  const canonical = mcpResourceUrl(publicUrl);
  return value === canonical || value === `${canonical}/` ? canonical : null;
}
