export function pictureResponse(png: Buffer | null, name: string) {
  if (!png) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(png), { headers: { "content-type": "image/png", "content-disposition": `inline; filename="${name}"` } });
}
