// /{restaurantId}/ redirects to the main language, with the token.
import type { APIRoute } from 'astro';
import { previewPath } from '../../lib/ctx';
import { errorResponse, loadSaved } from '../../lib/request';

export const GET: APIRoute = async ({ request, params, url }) => {
  try {
    const { content } = await loadSaved(request, params.restaurantId);
    return new Response(null, { status: 302, headers: { Location: previewPath(params.restaurantId!, content.languages[0]) + url.search } });
  } catch (e) {
    return errorResponse(e, request);
  }
};
