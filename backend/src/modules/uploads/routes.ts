import type { FastifyPluginAsync } from 'fastify';
import { parse } from '@/platform/http/errors.js';
import { requireAuth } from '@/platform/http/plugins/auth.js';
import { UploadBody, UploadResult } from './schemas.js';
import { UploadService } from './service.js';

/** Upload links. The file goes straight from the app to private storage, never through the API. */
export const uploadsModule: FastifyPluginAsync = async (app) => {
  const svc = new UploadService(app.c);

  app.post(
    '/uploads',
    {
      config: { idempotent: true, errors: ['RATE_LIMITED', 'UPSTREAM_UNAVAILABLE'] },
      schema: {
        tags: ['Uploads'],
        summary: 'Get a link to upload a file',
        description: `Step 1 of every upload. Gives a link that accepts this one file for 5 minutes.

**When to call:** after the user picks or takes the photo/PDF (and the app has compressed it), just before uploading.

**Next**
1. \`PUT\` the file to \`upload_url\`: the file as the raw body, with \`headers\` exactly as given. Show progress; on a network error retry the same PUT.
2. Send \`upload_id\` with the request that uses the file, e.g. \`POST /v1/me/memberships/{id}/verification\` with \`method: document\`.

**Good to know**
- The link only takes a file with this exact \`content_type\` and \`size\`. Anything else gets \`403\` from storage: ask for a new link.
- Link expired (after \`expires_at\`)? Ask for a new one. Use the file within 24 hours.
- Files are private. Nobody gets a public link.
- At most 20 links in 24 hours (\`RATE_LIMITED\`).
- \`UPSTREAM_UNAVAILABLE\`: uploads are not set up on this server.`,
        body: UploadBody,
        response: { 200: UploadResult },
      },
    },
    async (req) => svc.create(requireAuth(req), parse(UploadBody, req.body)),
  );
};
