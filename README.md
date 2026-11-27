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

Produtos ainda sem foto: Mussarela defumada, Panceta e Medalhão de abobrinha.

## Arquivos

- `index.html`, `estilo.css`, `app.js`: a página (não precisa mexer para atualizar o cardápio)
- `dados/cardapio.json`: produtos, preços, descrições e o lanche
- `img/`: logo, fotos das etapas do lanche e fotos dos produtos
- `video/lanche.mp4`: vídeo do preparo (o mesmo do card da TV), roda sem som, em loop, só enquanto está na tela; os tempos de cada etapa ficam em `video_inicio` no JSON
- `fontes/`: Barlow Condensed e Manrope (as mesmas do vídeo)
