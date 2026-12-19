// The scene viewer and timed landmarks share one local COLMAP job protocol.
export async function runColmapJob(mode, params, file, signal, status, output = mode) {
  const headers = {'X-Photo-Flow':'colmap'};
  const response = await fetch('/api/colmap/' + mode + '?' + new URLSearchParams(params), {
    method:'POST', headers, body:file, signal
  });
  if (!response.ok) throw new Error(await response.text());
  let pending = '', id, message;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.error) throw new Error(event.message);
      message = event.message;
      if (event.id) id = event.id;
      if (!signal.aborted) status(message);
    }
  }
  if (!id) throw new Error('COLMAP stopped before producing a point cloud.');
  const result = await fetch('/api/colmap/' + output + '?' + new URLSearchParams({id}), { headers, signal });
  if (!result.ok) throw new Error(await result.text() || 'Could not read the COLMAP point cloud.');
  return { id, message, result };
}
