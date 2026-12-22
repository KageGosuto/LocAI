import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// The interface inside the Android app. It shares the chat with the desktop interface in ui/.
export default defineConfig({ plugins: [react()], base: "./", server: { fs: { allow: [".."] } }, build: { outDir: "../dist-phone", emptyOutDir: true, chunkSizeWarningLimit: 2000 } });
