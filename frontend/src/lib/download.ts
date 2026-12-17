/** How long a downloaded file's object URL is kept. WebKit, and an installed app, may read the file a while after the click: 40 s, as FileSaver does. */
const REVOKE_AFTER_MS = 40_000

/** Saves `blob` as `fileName` through a link made for the purpose, then lets the link and the blob go. */
export function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.hidden = true
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
  }
}
