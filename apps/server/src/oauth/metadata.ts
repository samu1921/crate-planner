import { ALL_SCOPES } from './tokens.js';
import { mcpResourceUrl } from './resource.js';

/** RFC 9728 protected resource metadata for the MCP endpoint. */
export const protectedResourceMetadata = (publicUrl: string) => ({
  resource: mcpResourceUrl(publicUrl),
  authorization_servers: [publicUrl],
  scopes_supported: ALL_SCOPES,
  bearer_methods_supported: ['header'],
  resource_name: 'crate-planner',
});

/** RFC 8414 authorization server metadata (OAuth fields only, also served as the OIDC discovery path). */
export const authorizationServerMetadata = (publicUrl: string) => ({
  issuer: publicUrl,
  authorization_endpoint: `${publicUrl}/oauth/authorize`,
  token_endpoint: `${publicUrl}/oauth/token`,
  registration_endpoint: `${publicUrl}/oauth/register`,
  revocation_endpoint: `${publicUrl}/oauth/revoke`,
  scopes_supported: ALL_SCOPES,
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
  revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});
