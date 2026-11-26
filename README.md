<p align="center"><img src="ui/icon.png" width="96" alt="IsoTYPE"></p>

<h1 align="center">IsoTYPE</h1>
<p align="center"><i>Sua tipografia. Seu território.</i><br>Biblioteca e conversor de fontes para Windows, feito para quem trabalha com tipografia e design.</p>
<p align="center"><a href="../../releases/latest"><b>⬇ Baixar a versão portable</b></a> · Licença Apache 2.0</p>

---

## O que faz

**Biblioteca**
- Lê automaticamente as fontes do Windows e as pastas que você adicionar (.ttf, .otf, .ttc, .otc, .woff, .woff2)
- Agrupa por família, com amostra editável, modos Frase / Parágrafo / Cascata / Alfabeto, lista ou grade, tamanho de 12 a 160 px
- Favoritas, recentes, coleções (arraste a fonte para a coleção), classificação automática (serifada, sem serifa, display, manuscrita, mono)
- Ativa e desativa fontes da biblioteca sem instalar — ficam disponíveis nos outros programas enquanto o IsoTYPE estiver aberto
- Painel de informações: designer, versão, contornos, recursos OpenType, licença e permissões de embed (fsType), eixos de fontes variáveis com controle ao vivo

**Mapa de glifos**
- Todos os glifos de um estilo, agrupados por bloco Unicode, incluindo glifos sem Unicode (alternativas, ligaduras)
- Busca por caractere (`ç`), nome (`cedilla`) ou código (`U+00E7`)
- Desenho exato do contorno com linha de base, altura-x, versal, ascendente e descendente; largura e margens
- Verificação de cobertura para português, comparação do mesmo glifo entre famílias e exportação em PDF

**Conversor**
| Perfil | Saída |
|---|---|
| OpenType PS | `.otf` com contornos CFF (subrotinizado) |
| OpenType TT | `.ttf` com autohint (ttfautohint) |
| Webfont kit | `.woff2` + `.woff` + `stylesheet.css` + página de teste |
| Variável → estáticas | um arquivo por instância nomeada ou por instância personalizada |
| UFO 3 | `.ufo` editável (Glyphs, FontLab, RoboFont) |

Opções: remover sobreposições, renomear/mesclar família, subconjunto Unicode (Latin, Latin estendido, Latin + Cirílico) e organização da saída por família.

> Antes de converter uma fonte, confira a licença dela. O IsoTYPE mostra o fsType e o texto de licença gravados na fonte.

## Portable

Baixe o `.zip` em [Releases](../../releases/latest), extraia e abra `IsoTYPE.exe`. Não precisa instalar.
Tudo que o app guarda (coleções, favoritas, fontes importadas, cache) fica na pasta `data` ao lado do executável.

Requisitos: Windows 10 ou 11 (64 bits) com o Microsoft Edge WebView2 Runtime, que já vem no Windows 11 e na maioria das instalações do Windows 10.

## Rodar a partir do código

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python isotype.py              # janela nativa
.\.venv\Scripts\python isotype.py --browser    # modo dev: http://127.0.0.1:5179
```

Gerar o portable (`dist\IsoTYPE` e o `.zip`):

```powershell
.\build.ps1
```

## Arquitetura

```
isotype.py        ponto de entrada
app/engine.py     motor de fontes (fontTools): leitura, mapa de glifos, conversões
app/library.py    varredura, cache, coleções, favoritas, ativação (GDI AddFontResource)
app/server.py     ponte HTTP local (127.0.0.1 + token) entre interface e motor
app/main.py       janela nativa (pywebview / WebView2)
ui/               interface em HTML, CSS e JS, com modo claro e escuro
```

## Créditos

Criado por **Lyniker Paiva** e **Edison Rezende**.

Construído sobre software livre: fontTools, ttfautohint, skia-pathops, cffsubr (AFDKO), ufo2ft, ufoLib2, ufo-extractor, Brotli, pywebview e PyInstaller. Veja [NOTICE](NOTICE).

## Licença

[Apache License 2.0](LICENSE) © 2026 Lyniker Paiva e Edison Rezende
