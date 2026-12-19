import { createApp } from "./app";
const port = Number(process.env.PORT || 19082);
const server = createApp().listen(port, process.env.HOST || "127.0.0.1", () =>
  console.log(`Dojang Access Kit listening on ${port}`),
);
process.on("SIGTERM", () => server.close());
