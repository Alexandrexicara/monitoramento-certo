# AssistPro Monitor Android

Este módulo é o cliente Android inicial do monitor Aviamasters. Ele permite configurar a API do monitor, guardar o token localmente e solicitar ao Android a permissão oficial de captura de tela.

O workflow `.github/workflows/build-assistpro-apk.yml` gera `AssistPro-Monitor-debug.apk` e publica o arquivo como artefato do GitHub Actions.

## Limite atual

A versão inicial prepara o fluxo de captura autorizado e a configuração do backend. O OCR móvel contínuo, a leitura do contador e a classificação de encerramento/queda da rodada precisam ser implementados em uma etapa específica de `MediaProjection` e processamento de imagem. O APK não acessa outra tela sem a confirmação explícita do usuário, não realiza apostas e não prevê resultados.

## Uso esperado

1. Gerar o APK pelo painel administrativo.
2. Baixar e instalar no Android.
3. Informar a URL da API e o token do coletor.
4. Abrir o Aviamasters.
5. Autorizar a captura de tela no diálogo do Android.
6. Iniciar o monitoramento quando o módulo OCR móvel estiver habilitado.
