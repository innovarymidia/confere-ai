import { decodeWorkbookBuffer } from "./xlsxDecode";

interface WorkerRequest {
  buffer: ArrayBuffer;
  fileName?: string;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  try {
    const sheets = await decodeWorkbookBuffer(event.data.buffer, event.data.fileName);
    self.postMessage({ ok: true, sheets });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erro ao decodificar planilha.";
    self.postMessage({ ok: false, error: message });
  }
};
