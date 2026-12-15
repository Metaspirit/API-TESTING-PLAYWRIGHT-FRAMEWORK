import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import SwaggerParser from '@apidevtools/swagger-parser';
import type { DocumentedStatus, SecurityScheme } from '@core/collection';
import { ConfigError } from '@core/errors';
import type { OpenAPI, OpenAPIV3 } from 'openapi-types';
import swagger2openapi from 'swagger2openapi';
import {
  camelCase,
  HTTP_METHODS,
  kebabCase,
  keyFromPath,
  resourceFromPath,
  uniqueName,
  type ImportedApi,
  type ImportedEndpoint,
} from './model';
import { dereference, SchemaConverter } from './schemas';

type Json = Record<string, unknown>;

export interface OpenApiImport extends ImportedApi {
  readonly document: OpenAPIV3.Document;
  /** Response schemas by resource, then by schema ID. */
  readonly schemas: ReadonlyMap<string, Json>;
  readonly components: Json;
  /** Original path templates by "<resource>.<endpointKey>". */
  readonly templates: ReadonlyMap<string, string>;
}

const SPEC_FILE = /\.(json|ya?ml)$/i;
const SPEC_MARKER = /(?:^|[{,])\s*["']?(?:openapi|swagger)["']?\s*:\s*["']?\d/m;
const JSON_CONTENT = /^application\/(json|[\w.+-]+\+json)\b/i;

/** Finds the one OpenAPI or Swagger file in an API's test-basis folder, if there is one. */
export function findSpec(folder: string): string | undefined {
  const specs = readdirSync(folder)
    .filter((name) => SPEC_FILE.test(name) && !/\.postman_/i.test(name))
    .map((name) => path.join(folder, name))
    .filter((file) => SPEC_MARKER.test(readFileSync(file, 'utf8')));
  if (specs.length > 1) {
    throw new ConfigError(`Several specs found, choose one with --spec:\n  ${specs.join('\n  ')}`);
  }
  return specs[0];
}

/** Reads a file or URL, converts Swagger 2.0 to OpenAPI 3.0, and fails if the spec is invalid. */
async function loadDocument(source: string): Promise<OpenAPIV3.Document> {
  let document: OpenAPI.Document = await SwaggerParser.bundle(source);
  // Validation dereferences in place, hence the copies.
  await SwaggerParser.validate(structuredClone(document));
  if ('swagger' in document) {
    const converted = await swagger2openapi.convertObj(structuredClone(document), { patch: true });
    document = converted.openapi;
    await SwaggerParser.validate(structuredClone(document));
  }
  return document as OpenAPIV3.Document;
}

export async function readOpenApi(api: string, source: string): Promise<OpenApiImport> {
  const document = await loadDocument(source);
  const converter = new SchemaConverter(document as unknown as Json, api);
  const warnings: string[] = [];
  const endpoints: ImportedEndpoint[] = [];
  const schemas = new Map<string, Json>();
  const templates = new Map<string, string>();
  const keysByResource = new Map<string, Set<string>>();

  for (const [template, pathItem] of Object.entries(document.paths)) {
    const item = dereference<OpenAPIV3.PathItemObject>(document, pathItem);
    const { path: route, problem } = toRoute(template);
    if (problem) {
      warnings.push(`Skipped ${template}: ${problem}`);
      continue;
    }
    if ('trace' in item) warnings.push(`Skipped TRACE ${template}: method not supported`);

    for (const method of HTTP_METHODS) {
      const operation = item[method.toLowerCase() as OpenAPIV3.HttpMethods];
      if (!operation) continue;
      const label = `${method} ${template}`;

      const resource = kebabCase(operation.tags?.[0] ?? '') || resourceFromPath(template);
      const used = keysByResource.get(resource) ?? new Set<string>();
      keysByResource.set(resource, used);
      if (!operation.operationId) warnings.push(`${label}: no operationId, key made from the path`);
      const key = uniqueName(
        camelCase(operation.operationId ?? '') || keyFromPath(method, template),
        used,
      );

      templates.set(`${resource}.${key}`, template);
      const security = (operation.security ?? document.security ?? []).map((set) =>
        Object.keys(set),
      );
      const responses = Object.entries(operation.responses);
      endpoints.push({
        resource,
        key,
        method,
        path: route,
        security,
        responses: responses.map(([status]) => toStatus(status)),
      });

      for (const [status, value] of responses) {
        const response = dereference<OpenAPIV3.ResponseObject>(document, value);
        const content = Object.entries(response.content ?? {});
        const json = content.find(([type]) => JSON_CONTENT.test(type))?.[1];
        if (json?.schema) {
          const id = [api, resource, key, toStatus(status)].join('.');
          const group = schemas.get(resource) ?? {};
          group[id] = converter.convert(json.schema);
          schemas.set(resource, group);
        } else if (content.length > 0) {
          const types = content.map(([type]) => type).join(', ');
          warnings.push(`${label} ${status}: no JSON schema (${types})`);
        }
      }
      if (!responses.some(([status]) => /^2/.test(status))) {
        warnings.push(`${label}: no success response documented`);
      }
      if (security.length > 0 && !responses.some(([status]) => status === '401')) {
        warnings.push(`${label}: needs authentication but does not document 401`);
      }
    }
  }
  return {
    document,
    endpoints,
    schemas,
    templates,
    components: { [converter.componentsId]: converter.components() },
    securitySchemes: readSecuritySchemes(document, warnings),
    warnings,
  };
}

const toStatus = (status: string): DocumentedStatus =>
  /^\d+$/.test(status) ? Number(status) : (status.replace(/xx$/i, 'XX') as DocumentedStatus);

/** "/a/{some-id}" becomes "/a/:someId". Parameters must start their segment. */
function toRoute(template: string): { path: string; problem?: string } {
  const route = template.replace(/(?<=\/)\{([^}]+)\}/g, (_, name: string) => `:${camelCase(name)}`);
  return /[{}]/.test(route)
    ? { path: route, problem: 'a parameter in the middle of a segment is not supported' }
    : { path: route };
}

function readSecuritySchemes(
  document: OpenAPIV3.Document,
  warnings: string[],
): Record<string, SecurityScheme> {
  const schemes: Record<string, SecurityScheme> = {};
  for (const [name, value] of Object.entries(document.components?.securitySchemes ?? {})) {
    const scheme = toSecurityScheme(dereference<OpenAPIV3.SecuritySchemeObject>(document, value));
    if (scheme) schemes[name] = scheme;
    else warnings.push(`Security scheme "${name}" is not supported; calls that need it will fail`);
  }
  return schemes;
}

function toSecurityScheme(scheme: OpenAPIV3.SecuritySchemeObject): SecurityScheme | undefined {
  switch (scheme.type) {
    case 'apiKey':
      return { type: 'apiKey', in: scheme.in as 'header' | 'query' | 'cookie', name: scheme.name };
    case 'http': {
      const kind = scheme.scheme.toLowerCase();
      return kind === 'basic' || kind === 'bearer' ? { type: 'http', scheme: kind } : undefined;
    }
    case 'openIdConnect':
      return { type: 'openIdConnect' };
    case 'oauth2': {
      const { clientCredentials, password, authorizationCode } = scheme.flows;
      // Flows that a test client can complete on its own come first.
      if (clientCredentials) {
        return {
          type: 'oauth2',
          flow: 'clientCredentials',
          tokenUrl: clientCredentials.tokenUrl,
        };
      }
      if (password) return { type: 'oauth2', flow: 'password', tokenUrl: password.tokenUrl };
      return { type: 'oauth2', flow: authorizationCode ? 'authorizationCode' : 'implicit' };
    }
    default:
      return undefined;
  }
}
