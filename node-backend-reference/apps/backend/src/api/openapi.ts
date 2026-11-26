/**
 * TOPIC: API documentation generated from the SAME zod schemas used for validation (DRY:
 * docs can never drift from the code). Served at GET /docs (Swagger UI) and /openapi.json.
 */
import { OpenAPIRegistry, OpenApiGeneratorV3 } from '@asteasolutions/zod-to-openapi';

export const registry = new OpenAPIRegistry();

export const bearerAuth = registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

export function buildOpenApiDocument() {
  return new OpenApiGeneratorV3(registry.definitions).generateDocument({
    openapi: '3.0.3',
    info: {
      title: 'K8s Cost Tracker API',
      version: '1.0.0',
      description: 'Multi-tenant SaaS reference backend (Node.js + TypeScript).',
    },
    servers: [{ url: '/' }],
  });
}
