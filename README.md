# Cardápio digital · Edu Espetinhos

Página publicada em **https://gustssy.github.io/cardapio/** (é o endereço do QR Code do vídeo da TV).

## Como atualizar

Todo o conteúdo fica em um único arquivo: [`dados/cardapio.json`](dados/cardapio.json).
Dá para editar direto pelo site do GitHub (abra o arquivo → ícone de lápis → **Commit changes**).
Em cerca de 1 minuto a página já mostra a mudança, e o QR Code continua o mesmo.

- **Preço:** altere o número em `"preco"`. Use ponto para centavos (`16.5` = R$ 16,50).
- **Descrição ou nome:** altere `"descricao"` ou `"nome"`.
- **Foto de um produto:** envie a imagem para a pasta `img/produtos/` e escreva o caminho em `"foto"`,
  por exemplo `"foto": "img/produtos/panceta.webp"`. Toda foto aparece com o aviso “Imagem ilustrativa”.
- **Produto novo:** copie um bloco `{ ... }` de um item da mesma categoria e altere os campos.

Todos os produtos têm foto.

## Arquivos

- `index.html`, `estilo.css`, `app.js`: a página (não precisa mexer para atualizar o cardápio)
- `dados/cardapio.json`: produtos, preços, descrições e o lanche
- `img/`: logo, fotos das etapas do lanche e fotos dos produtos
- `video/historia-1..6.mp4`: o vídeo do lanche em formato Stories (uma fase por etapa + lanche pronto). Cada etapa do JSON aponta para o seu vídeo em `"video"`; a fase final fica em `lanche.final`.
- `video/fundo.mp4`: churrasqueira em movimento usada como fundo da página
- `fontes/`: Barlow Condensed e Manrope (as mesmas do vídeo)
