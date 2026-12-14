// Ajudas para testes de tela. O app não usa mais o confirm() do navegador (some em Android/Electron/janelas embutidas):
// usa uma janela própria (role="alertdialog"). Estes ajudantes clicam nela como a pessoa faria.

/**
 * confirma sozinho toda janela de confirmação do app que aparecer, a qualquer momento (equivale ao antigo
 * page.on('dialog', d => d.accept())). Roda em segundo plano até a página fechar.
 */
export function autoConfirm(page) {
  let on = true;
  page.on('close', () => (on = false));
  void (async () => {
    while (on) {
      try {
        const botao = page.locator('[role="alertdialog"] button').last(); // o último botão é o de confirmar
        if (await botao.count()) await botao.click({ timeout: 1000 });
      } catch {
        /* a janela fechou no meio: segue */
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
}

/** texto da janela de confirmação aberta (para conferir a mensagem) */
export const confirmText = (page) => page.getByRole('alertdialog').innerText();

// Abre o mesmo painel que as pessoas usam para acessar os recursos da chamada.
export async function openCallTools(page) {
  const toggle = page.locator('.voice-controls').getByRole('button', { name: 'Recursos da call', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  return page.locator('.call-tools-pop');
}

export async function useCallTool(page, name) {
  const tools = await openCallTools(page);
  await tools.getByRole('button', { name, exact: true }).click();
}

/** Arrasta um dos controles de tamanho do vídeo na tela. */
export async function dragMediaHandle(page, name, dx, dy) {
  const handle = page.getByRole('button', { name, exact: true });
  await handle.waitFor();
  const rect = await handle.boundingBox();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}
