import { render, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
// O teste cobre o controle legado já usado exclusivamente pelo Marketplace; não cria um novo uso no produto.
// eslint-disable-next-line no-restricted-imports
import { Segmentado } from "../../../../../web/react/marketplace/pecas.tsx";

it("Granola não oferece o nível Ler e alterar no Marketplace React", () => {
  const tela = render(<Segmentado rotulo="Acesso ao Granola" atual="leitura" somenteLeitura aoEscolher={vi.fn()} />);
  const grupo = within(tela.getByRole("group", { name: "Acesso ao Granola" }));
  expect(grupo.getAllByRole("button").map((b) => b.textContent)).toEqual(["Nenhum", "Ler"]);
  expect(grupo.queryByRole("button", { name: "Ler e alterar" })).toBeNull();
});
