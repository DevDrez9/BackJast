/**
 * Proceso supervisado del back con PM2 (B1 del 19-11: el cron de las 08:45 no
 * corrió porque el servidor no estaba arriba; sin cron no se arman las rutas
 * de recojo y las tiendas se quedan sin recojo).
 *
 *   npm run build
 *   npx pm2 start ecosystem.config.js      # arranca y reinicia solo si se cae
 *   npx pm2 save && npx pm2 startup        # que vuelva a arrancar con la máquina (Linux)
 *   npx pm2 logs back-market               # logs
 *
 * En Windows, para que arranque con la máquina: `npm i -g pm2 pm2-windows-startup`
 * y `pm2-startup install`, o registrar `node dist/main.js` como servicio con NSSM.
 *
 * UNA sola instancia: los crons (turnos, prioritarios, escrow) no deben correr dos veces.
 */
module.exports = {
  apps: [
    {
      name: 'back-market',
      script: 'dist/main.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      restart_delay: 5000,
      max_restarts: 50,
      min_uptime: '30s',
      max_memory_restart: '1G',
      kill_timeout: 10000,
      time: true,
      env: { NODE_ENV: 'production' },
    },
  ],
};
