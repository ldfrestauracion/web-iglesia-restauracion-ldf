# Detección de directos de Restauración LDF

La portada da prioridad al enlace de Facebook o YouTube que el equipo publica desde **En vivo** en el portal. Consulta `/api/contenido/medios/directo` cada 30 segundos mientras la pestaña está visible. Si el portal solo obtuvo un enlace corto de Facebook, la portada permite abrirlo directamente en Facebook. Al retirar o vencer el enlace, la portada retoma la configuración manual del HTML y después la detección automática de YouTube.

## Detección automática

El Worker consulta las emisiones activas del canal de YouTube cada minuto. La web consulta `/api/en-vivo` al abrir la portada y cada 30 segundos mientras la pestaña está visible. Solo se anuncian emisiones públicas que YouTube marca en estado `live`. Si YouTube permite inserción, aparece **Reproducir aquí**. El enlace a YouTube sigue disponible. Una transmisión manual vigente tiene prioridad.

El servicio cubre únicamente `restauracionldf.com/api/en-vivo`. El sitio estático y la redirección de GitHub Pages se publican por separado.

## Conectar el canal

1. En Google Cloud, habilita **YouTube Data API v3**. Crea un cliente OAuth 2.0 de tipo **Aplicación web** y agrega `https://developers.google.com/oauthplayground` como URI de redirección. Para uso permanente, revisa el estado de publicación del consentimiento. Google limita a siete días los refresh tokens de proyectos externos en modo de prueba para este permiso.
2. En [OAuth Playground](https://developers.google.com/oauthplayground/), activa **Use your own OAuth credentials** e introduce los datos de tu cliente. Autoriza `https://www.googleapis.com/auth/youtube.readonly` seleccionando el canal **Iglesia de Cristo Restauración Lo de Fuentes**. Canjea el código de autorización y conserva el **refresh token** de forma privada.
3. Cuando autorices la publicación, despliega el Worker e introduce los tres valores como secretos de Cloudflare. Ejecuta desde la raíz del repositorio en Git Bash:

   ```bash
   npx wrangler login
   npx wrangler deploy --config live-worker/wrangler.jsonc
   npx wrangler secret put YOUTUBE_CLIENT_ID --config live-worker/wrangler.jsonc
   npx wrangler secret put YOUTUBE_CLIENT_SECRET --config live-worker/wrangler.jsonc
   npx wrangler secret put YOUTUBE_REFRESH_TOKEN --config live-worker/wrangler.jsonc
   ```

4. Comprueba `curl -i https://restauracionldf.com/api/en-vivo`. Una respuesta 200 con `"stream":null` indica que la consulta funcionó y el canal está fuera del aire. Un 503 indica que aún no hay una consulta reciente. Revisa los eventos programados del Worker si persiste. Publica también la versión de la portada que consume este endpoint.

## Prueba local

```bash
node --test live-worker/youtube.test.mjs
npx wrangler deploy --dry-run --config live-worker/wrangler.jsonc --outdir /tmp/ldf-live-dry-run
```

Referencias: [YouTube Live Streaming API](https://developers.google.com/youtube/data/live/reference/rest/v3/liveBroadcasts/list), [caducidad de refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration), [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) y [secretos de Workers](https://developers.cloudflare.com/workers/configuration/secrets/).
