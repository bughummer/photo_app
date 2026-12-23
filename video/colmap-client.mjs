// The scene viewer and timed landmarks share one local COLMAP job protocol.
const headers = {'X-Photo-Flow':'colmap'};

export async function installedTrees() {
  const response = await fetch('/api/colmap/trees', { headers });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export async function streamJob(mode, params, file, signal, status, onProgress) {
  const response = await fetch('/api/colmap/' + mode + '?' + new URLSearchParams(params), {
    method:'POST', headers, body:file, signal
  });
  if (!response.ok) throw new Error(await response.text());
  let pending = '', completed;
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    pending += chunk;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.error) throw new Error(event.message);
      if (event.id || event.done) completed = event;
      if (!signal.aborted) {
        onProgress?.(event);
        if (!event.heartbeat) status(event.message);
      }
    }
  }
  if (!completed) throw new Error('COLMAP stopped before finishing.');
  return completed;
}

export async function getOutput(output, id, signal) {
  const result = await fetch('/api/colmap/' + output + '?' + new URLSearchParams({id}), { headers, signal });
  if (!result.ok) throw new Error(await result.text() || 'Could not read the COLMAP point cloud.');
  return result;
}

export async function runColmapJob(mode, params, file, signal, status, output = mode, onProgress) {
  const event = await streamJob(mode, params, file, signal, status, onProgress);
  const result = await getOutput(output, event.id, signal);
  return { ...event, result };
}
