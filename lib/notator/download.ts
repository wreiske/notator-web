export function triggerDownload(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes.slice().buffer], {
    type: "application/octet-stream",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
