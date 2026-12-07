# AssistPro Monitor — Windows

Aplicativo complementar para selecionar uma região da tela, fazer OCR contínuo dos multiplicadores visíveis e registrar resultados autenticados na API do Monitor Aviator.

## Perfil identificado

O jogo observado no site é **Aviamasters**, da **BGaming**. O arquivo `aviamasters-bgaming.json` registra o perfil de coleta por tela, a expressão de multiplicador, o limite público de x250 e os parâmetros de validação.

O catálogo público da plataforma permite localizar/lançar o jogo, mas não contém o motor interno do Aviamasters. A BGaming informa que sua integração B2B usa API para lançamentos, sincronização de apostas, saldo e relatórios, mediante onboarding e documentação do operador. Esse acesso não está embutido no repositório público PlayBlock.

## Configuração do servidor

No serviço da API, configure as variáveis:

- `COLLECTOR_TOKEN`: token secreto usado pelo aplicativo desktop.
- `DATABASE_URL`: conexão PostgreSQL.
- `ADMIN_PASSWORD`: senha administrativa.
- `ADMIN_SESSION_SECRET`: segredo longo e aleatório para sessões administrativas.
- `WEB_ORIGIN`: origem exata do painel web, por exemplo `https://monitor-aviator.netlify.app`.

O coletor exige o mesmo `COLLECTOR_TOKEN` na tela de configuração. Não coloque esse valor em um repositório público nem compartilhe o token em capturas de tela. Se houver suspeita de vazamento, gere outro token e distribua-o somente para os coletores autorizados.

## Botão de geração do Windows

O painel administrativo possui o botão **Gerar AssistPro-Monitor.exe**. Ele solicita o workflow do GitHub Actions através da API do Render, acompanha o estado do build e baixa o artefato quando o runner Windows concluir.

Para habilitar o botão, configure no Render a variável secreta `GITHUB_ACTIONS_TOKEN` com um token do GitHub que tenha permissão para executar workflows no repositório. O token fica somente no backend; nunca deve ser colocado no Netlify, no JavaScript do painel ou no aplicativo desktop. Também são configuradas `GITHUB_REPO` e `GITHUB_WORKFLOW` pelo `render.yaml`.

## Gerar EXE

O GitHub Actions gera o pacote Windows em **Actions → Build AssistPro Monitor for Windows → Artifacts**. O ZIP contém o executável e dependências.

## Uso

1. Extraia o ZIP e abra `AssistPro-Monitor.exe`.
2. Informe o endereço da API e o `COLLECTOR_TOKEN`.
3. Abra o Aviamasters e aguarde o multiplicador/contador ficar visível.
4. Selecione somente a região onde aparece esse valor.
5. Clique em iniciar.
6. Confira os resultados no painel configurado.

O monitor só lê o que está visível na tela. Não acessa contas, não interage com apostas e não prevê resultados. OCR pode errar; confira os dados registrados. As estatísticas servem para descrever o histórico observado e não garantem a próxima rodada.
