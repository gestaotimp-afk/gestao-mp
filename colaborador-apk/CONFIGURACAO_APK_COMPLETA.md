# Especificação Completa — APK do Colaborador (Meri Pobo Suporte TI)

Use este documento como guia/prompt completo caso queira recriar o **APK do Colaborador** em um novo projeto separado no AI Studio ou GitHub, mantendo **100% de compatibilidade** com o painel da Administração de TI (`empyrean-hawk-t8spf`).

---

## 1. Regra Principal de Integração (IMPORTANTE)

- **NÃO crie um novo banco Firestore** no novo projeto: o APK deve conectar exatamente no mesmo projeto Firebase e banco Firestore do painel ADM de TI.
- **NÃO sobrescreva as `firestore.rules` do projeto `empyrean-hawk-t8spf`**, pois as regras de segurança que aceitam tanto o ADM de TI quanto os colaboradores (`isSignedIn()`) já estão publicadas no projeto.
- No Console do Firebase (**Authentication > Sign-in method**), o provedor **E-mail/senha** já está habilitado.

### `firebase-applet-config.json` (copiar exatamente igual)

```json
{
  "projectId": "empyrean-hawk-t8spf",
  "appId": "1:461399911130:web:2cdea02589806c724953e3",
  "apiKey": "AIzaSyC9RcAEOnose_EFn_ZHdxR5PkpGnEd8h-Y",
  "authDomain": "empyrean-hawk-t8spf.firebaseapp.com",
  "storageBucket": "empyrean-hawk-t8spf.firebasestorage.app",
  "messagingSenderId": "461399911130",
  "measurementId": "",
  "oAuthClientId": "461399911130-pdkl3f405rjuoc7hr1ntb3kjpshntpsk.apps.googleusercontent.com",
  "recaptchaSiteKey": "",
  "firestoreDatabaseId": "ai-studio-bedd7175-e140-44a7-8286-1ed49935bb4e"
}
```

> **Inicialização obrigatória do Firestore:**
> `export const db = getFirestore(app, 'ai-studio-bedd7175-e140-44a7-8286-1ed49935bb4e');`

---

## 2. Configuração Mobile / Capacitor (`capacitor.config.ts`)

- **App ID:** `com.meripobo.suporteti`
- **Nome do App:** `Meri Pobo Suporte TI`
- **webDir:** `dist`
- **androidScheme:** `https`, `allowMixedContent: false`
- **allowNavigation:** `accounts.google.com`, `*.firebaseapp.com`, `*.googleapis.com`, `wa.me`, `api.whatsapp.com`
- **Dependências:** React 19, Vite, Tailwind CSS v4, `firebase`, `lucide-react`, `@capacitor/core`, `@capacitor/android`, `@capacitor/app`, `@capacitor/cli`.
- **Logo oficial:** `public/meri-pobo-logo.png` (também copiada em `colaborador-apk/public/meri-pobo-logo.png`).
- **Permissões Android (`AndroidManifest.xml` após `npx cap add android`):**
  - `<uses-permission android:name="android.permission.CAMERA" />`
  - `<uses-permission android:name="android.permission.RECORD_AUDIO" />`
- **Atualização automática sem reinstalar o APK:** No novo projeto do APK no AI Studio, após clicar em **Publish**, configure `CAPACITOR_SERVER_URL=<URL_PUBLICADA_DO_APK>` ao rodar `npx cap sync android` (ou defina `server.url` em `capacitor.config.ts`). Assim, toda mudança publicada no AI Studio aparece automaticamente nos celulares que já têm o APK instalado, sem precisar gerar um novo `.apk` (a menos que altere permissões nativas do Android).

---

## 3. Variáveis de Ambiente (`.env.example`)

Para disparo automático em grupo de WhatsApp dos 3 TIs ao abrir chamado:
```env
VITE_WHATSAPP_WEBHOOK_URL=
VITE_WHATSAPP_GROUP_ID=
```

Contatos da equipe de TI cadastrados no app:
- **James:** `88993271130`
- **Hugo:** `88992711231`
- **Lucas:** `88993151656`

---

## 4. Identidade Visual & Tela de Login

- **Paleta:** Fundo `#090E1A`, cards `#111827`, bordas `slate-800` (`#1E293B`), destaque âmbar `#FBBF24` e azul celeste `#38BDF8`.
- **Fontes:** `Plus Jakarta Sans` (títulos) e `DM Sans` (texto).
- **Barras de rolagem:** Ocultar visualmente (`scrollbar-width: none` e `::-webkit-scrollbar { display: none }`) mantendo a rolagem funcionando por toque/scroll.
- **Tela inicial (deslogado):**
  - Efeitos de abertura por 3 segundos: brilho atmosférico radial, grade pontilhada, feixe scanner descendo, zoom suave na logo oficial com reflexo diagonal metálico e pulso na borda do card.
  - Título: `Suporte TI — Colaborador`
  - Subtítulo: `Jaguaruana (JAG) · Limoeiro do Norte (LIM)` *(sem mencionar Russas)*
  - Abas no card: **Entrar** e **Criar Conta**.
  - Normalização de login: se o colaborador digitar apenas um usuário (ex.: `joao.silva`), converte para `joao.silva@colaborador.meripobo.local` no Firebase Auth; se digitar um e-mail com `@`, usa o e-mail direto. Bloquear criação de conta com `j4mesoliiveira1987@gmail.com` e `gestaotimp@outlook.com.br`.
  - Campos de **Criar Conta:** Seu Nome Completo, Unidade (`JAG` = Jaguaruana, `LIM` = Limoeiro), Setor / Local, Crie um Login, Crie uma Senha (mín. 6 dígitos com botão de exibir/ocultar).
  - Rodapé inferior: `Sistema Criado por James`

---

## 5. Tela Principal do Colaborador (Logado)

- **Top bar:** `Meri Pobo Suporte TI` + botões `Cadastro` e `Sair`.
- **Cartão de boas-vindas:** `Olá, {nome}`, fazenda (`Fazenda de Jaguaruana` ou `Fazenda de Limoeiro`) + setor, e botão `+ Abrir Ticket para Suporte TI` (fixo no rodapé no celular).
- **Lista de atendimentos (sem KPIs e sem abas de filtro):**
  - Ocultar chamados com `status === 'cancelado'`.
  - Exibir **1 único cartão em destaque (`Atendimento Atual`)** com o chamado ativo/mais recente.
  - **Classificação por cores** (sem escrever `"Urgência Crítica"` no cartão):
    - `baixa` -> Verde (`emerald-400`)
    - `media` -> Amarelo (`amber-400`)
    - `alta` -> Laranja (`orange-500`)
    - `critica` -> Vermelho (`rose-500`)
    - Mostrar legenda discreta com as 4 cores no título `Atendimento Atual`, borda esquerda colorida no cartão e bolinha colorida ao lado do código `CH-...`.
  - Bloco **Situação do Atendimento** dentro do cartão mostrando em tempo real o responsável (`assignedTo`) e a atualização (`resolution`) enviada pelo ADM de TI.
  - Chamados mais antigos ficam recolhidos no botão expansível `Atendimentos anteriores (X)` em linhas compactas de 1 linha (bolinha colorida + código + título + status).
- **Rodapé:** `Sistema Criado por James`.

---

## 6. Abrir Chamado (`OpenTicketModal`)

- Campos: Nome do Colaborador, Unidade (`Fazenda de Jaguaruana` / `Fazenda de Limoeiro`), Setor / Local, **Classificação por Cor** (4 botões coloridos: Verde `Baixa`, Amarelo `Média`, Laranja `Alta`, Vermelho `Crítica`), Assunto e Descrição. *(Não exibir campo "Ramal / Seu WhatsApp" neste formulário.)*
- **Anexos separados e limitados:**
  - **Enviar Foto (máx. 4 fotos):** aceita múltiplas imagens até o limite de 4; comprime no canvas (WebP/JPEG até 750 KB) e grava inline na subcoleção `attachments`.
  - **Gravar Vídeo (máx. 1 vídeo de até 10 segundos):** abre a câmera do celular ao vivo (`getUserMedia` + `MediaRecorder`) com contador regressivo e parada automática aos **10 segundos**; fallback para `<input type="file" accept="video/*" capture="environment" />` validando duração `<= 10s` e tamanho `<= 35 MB` (envia para Storage ou inline até 600 KB).
  - Aviso visível: *"Fotos: limite de apenas 4 fotos. Vídeo: abre a câmera do celular para gravar apenas 10 segundos."*
- Destino e envio:
  - Aviso: *"Sua solicitação será enviada para SUPORTE T.I"* + menção automática aos 3 TIs (`James, Hugo, Lucas`).
  - Botão principal: **Enviar para SUPORTE T.I**.
  - Ao concluir: mostrar apenas a mensagem **"Sua solicitação foi enviada com sucesso para a equipe!"** e botão **Concluir** (sem botões manuais de abrir WhatsApp ou copiar texto).
  - Se `VITE_WHATSAPP_WEBHOOK_URL` estiver preenchida, fazer `POST` automático em JSON com `ticketCode`, `title`, `unit`, `sector`, `urgency`, `requesterName`, `description`, `formattedMessage`, `groupId` (se informado) e `recipients`.

---

## 7. Detalhes do Chamado (`TicketDetailSheet`)

- Cabeçalho com código, status (`Em Andamento`, `Aguardando Outros Setores`, `Finalizado`), título e bolinha colorida da classificação (sem texto `"Urgência ..."`).
- Descrição, responsável TI e bloco **Informação do Atendimento**.
- Visualização de fotos (com zoom ao tocar) e player de vídeo.
- **Chat em tempo real** (`ti_tickets/{ticketId}/messages`): exibe mensagens do ADM de TI e permite resposta do colaborador enquanto o chamado estiver `aberto`, `em_atendimento` ou `aguardando_usuario`.
- **Cancelar / Remover Chamado** (quando `aberto` ou `aguardando_usuario`): confirmação em 2 passos alterando `status` para `'cancelado'`.

---

## 8. Estrutura Exata de Dados no Firestore (Obrigatória para passar nas Rules)

1. **`users/{uid}` e `users/{uid}/private/info`**
   - `users/{uid}`: `uid`, `displayName` (`1..120`), `createdAt`, `updatedAt`.
   - `users/{uid}/private/info`: `uid`, `email` (`3..254`), `updatedAt` (permite que o painel TI visualize o login exato cadastrado).
2. **`ti_tickets/{ticketId}`**
   - Campos obrigatórios na criação (`create`):
     - `ownerId`: `request.auth.uid`
     - `ticketCode`: `^CH-[A-Z0-9]+$` (3..20 chars)
     - `requesterName`: string (1..120)
     - `requesterContact`: string (0..80)
     - `unit`: `'JAG' | 'LIM' | 'AMBAS'`
     - `sector`: string (1..100)
     - `category`: `'outros'` (aceitos: `'computador' | 'rede_internet' | 'impressora' | 'sistema_acesso' | 'cameras_cftv' | 'telefonia_ramal' | 'outros'`)
     - `urgency`: `'baixa' | 'media' | 'alta' | 'critica'`
     - `title`: string (1..180)
     - `description`: string (0..2000)
     - `status`: `'aberto'`
     - `assignedTo`: `''`
     - `resolution`: `''`
     - `attachmentsCount`: int `0..10`
     - `createdAt`, `updatedAt`: `serverTimestamp()`
3. **`ti_tickets/{ticketId}/attachments/{attachmentId}`**
   - Campos obrigatórios: `ownerId`, `ticketId`, `fileName` (1..140), `mimeType` (`^(image|video)/...`), `kind` (`'image' | 'video'`), `storageType` (`'storage' | 'inline'`), `url` (1..900000), `sizeBytes` (int `1..52428800`), `createdAt`.
4. **`ti_tickets/{ticketId}/messages/{messageId}`**
   - Campos obrigatórios na criação pelo colaborador: `ticketId`, `senderRole: 'collaborator'`, `senderName` (1..120), `statusAtSend`, `body` (1..2000), `createdAt`.
