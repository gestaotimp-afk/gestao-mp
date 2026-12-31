# Meri Pobo Suporte TI — APK do Colaborador (Capacitor)

Este aplicativo móvel fica na pasta `colaborador-apk/` e está **100% integrado** ao mesmo projeto Firebase e banco Firestore (`ai-studio-bedd7175-e140-44a7-8286-1ed49935bb4e`) do painel da Administração de TI.

## Como gerar o APK no Android Studio

1. Entre na pasta `colaborador-apk`:
   ```bash
   cd colaborador-apk
   npm install
   ```
2. Gere o build web e sincronize com o projeto Android do Capacitor:
   ```bash
   npm run build
   npx cap add android   # execute apenas na primeira vez
   npx cap sync android
   ```
3. Abra no Android Studio:
   ```bash
   npm run cap:android
   ```
4. No Android Studio:
   - Aguarde o Gradle finalizar a sincronização.
   - Acesse **Build > Build Bundle(s) / APK(s) > Build APK(s)** para gerar o `.apk` instalável.

## Observações importantes de integração

- **Login e Senha no APK:** No Console do Firebase (**Authentication > Sign-in method**), ative o provedor **E-mail/senha** (`Email/Password`). Assim cada colaborador cria seu próprio login e senha na tela inicial do aplicativo.
- **Câmera para vídeo de até 10s no APK:** Após rodar `npx cap add android`, abra `android/app/src/main/AndroidManifest.xml` e garanta que existam `<uses-permission android:name="android.permission.CAMERA" />` e `<uses-permission android:name="android.permission.RECORD_AUDIO" />` para a câmera abrir no celular ao gravar vídeos.
- **Disparo automático no Grupo do WhatsApp da TI (James, Hugo e Lucas):** Para a mensagem cair automaticamente no grupo do WhatsApp assim que o chamado for enviado, configure `VITE_WHATSAPP_WEBHOOK_URL` (e opcionalmente `VITE_WHATSAPP_GROUP_ID`) no `.env` antes do `npm run build` apontando para o seu servidor/gateway WhatsApp (Evolution API, Z-API ou n8n/Make).
