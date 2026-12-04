import { createGameServer } from './server';

const port = Number(process.env.PORT ?? 8790);
const host = process.env.HOST ?? '127.0.0.1';
const { http, close } = createGameServer({
  webRoot: process.env.WEB_ROOT,
  maxConnections: process.env.MAX_CONNECTIONS ? Number(process.env.MAX_CONNECTIONS) : undefined,
  maxConnectionsPerIp: process.env.MAX_CONNECTIONS_PER_IP ? Number(process.env.MAX_CONNECTIONS_PER_IP) : undefined,
});
http.listen(port, host, () => console.log(`対局サーバー http://${host}:${port}`));
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    close();
    process.exit(0);
  });
}
