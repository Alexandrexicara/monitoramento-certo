# Escopo da integração com PlayBlock

## Resultado da inspeção

O site público referencia `https://github.com/playnance-games/PlayBlock`. O repositório é público e contém documentação do ecossistema, contratos Solidity e um guia de SSO para carteiras/iframes.

A documentação `Game_tech_specs.md` descreve principalmente o jogo **UpVsDown**, com pools baseados em preço, contratos e notificações de rodadas. Os contratos expõem eventos como `RoundEnded`, `TradePlaced`, `TradeReturned`, `GameStarted` e `RoundDistributed`.

Isso não é o mesmo protocolo do jogo Crash/Aviator. Os contratos UpVsDown não devem ser tratados como fonte de multiplicadores do avião, e os endereços/WebSockets documentados não devem ser conectados ao monitor sem confirmar que correspondem ao jogo correto.

## O que foi aproveitado no Monitor Aviator

- Separação explícita entre fonte de dados e origem do evento.
- Identificador único por evento (`eventId`) para deduplicação.
- Registro de horário, origem e estado de publicação.
- Princípio de consumir somente eventos autorizados e de leitura.
- Nenhuma função de aposta, carteira, assinatura ou alteração de contrato foi adicionada ao monitor.

## O que não foi reutilizado

- Contratos de tokens ou de apostas.
- Endereços de carteiras e contratos como se fossem do Aviator.
- WebSockets de notificações de UpVsDown como se fossem o feed do Crash.
- Fluxos de SSO ou conexão de carteira.

## Próximo ponto de integração legítimo

Se o jogo Crash/Aviator tiver um feed interno oficial, ele deve enviar eventos somente de leitura, por exemplo:

```json
{
  "eventId": "round-123",
  "type": "round_finished",
  "multiplier": 2.35,
  "occurredAt": "2026-12-07T12:00:00.000Z"
}
```

Esse feed deve ser autenticado, limitado ao ambiente autorizado e documentado pelo proprietário da plataforma. Sem ele, o coletor OCR continua sendo a fonte compatível com o código disponível.

O monitor descreve e audita rodadas observadas. Nenhum componente pode garantir ou antecipar legitimamente o resultado de uma rodada aleatória.
