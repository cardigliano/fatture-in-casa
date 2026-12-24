// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

// File importati come testo (Vite `?raw`): gli schemi XSD inclusi nell'app.
declare module '*?raw' {
  const content: string
  export default content
}

// File incorporati come data URL (Vite `?inline`): il font dei PDF.
declare module '*?inline' {
  const dataUrl: string
  export default dataUrl
}
