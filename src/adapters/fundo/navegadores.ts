import { randomUUID } from "node:crypto";
import { FERRAMENTAS_NAVEGADOR, FERRAMENTAS_NAVEGADOR_DIRETAS, NAVEGADOR_SO_LEITURA, type NomeFerramentaNavegador } from "../../contracts/ferramentas-navegador.ts";
import type { JsonSchema } from "../../contracts/json-schema.ts";
import type { Executor } from "../../contracts/evento.ts";
import type { AbaNavegador, CaixaNavegador, EntradaNavegador, EscolhaLoginNavegador, FonteCofre, GravacaoNavegador, LugarNavegador, OpcaoLogin, OperacaoEnsinar, OperacaoNavegador, PassoNavegador, PedidoDaVistaNavegador, TarefaEnsinada, VistaNavegador } from "../../contracts/navegador-do-bot.ts";
import type { RecursoArquivoNavegador } from "../../contracts/navegador-arquivos.ts";
import type { PerfilNavegador } from "../../contracts/navegador-perfil.ts";
import type { PlanoTurno } from "../../contracts/plano-turno.ts";
import { TIPOS_DESAFIO_NAVEGADOR, type DesafioNavegador, type TipoDesafioNavegador } from "../../contracts/navegador-desafio.ts";
import { classificarDesafio, lerSinaisDaPagina, tipoDoPedidoDeAjuda, type DesafioDetectado } from "../../domain/desafio-navegador.ts";
import { ErroDeDominio } from "../../domain/erro.ts";
import { modoNoTurno } from "../../domain/modo-aprovacao.ts";
import { motorLe, tipoDoAnexo } from "../../domain/anexo.ts";
import { alvoMaisGrave, classificarAcao, decidirNoNavegador, juntarLiberacoes, perguntaDaAcao, SEM_LIBERACOES, siteLegivel, teclaAciona, type AlvoResolvido, type LiberacoesNavegador } from "../../domain/navegador-aprovacao.ts";
import { scriptSoLeitura } from "../../domain/navegador-script-leitura.ts";
import { type Assentamento, instrucaoNaoAssentou } from "../../domain/navegador-quietude.ts";
import { jsAlvoNoPonto, jsAlvosDaBusca, jsAlvosDoSeletor, lerAlvos, type AlvoLido } from "../navegador/alvo-na-pagina.ts";
import { aplicarDigitacao, codigoValido, conferirLogin, destinoNaPagina, DIGITADO_DURA_MS, dominioRegistravel, ehLoginDoGoogle, googleRecusouOLogin, hostDoSite, itemCasaComHost, textosDoAparelho, type AparelhoDaPessoa, OPCOES_MAX, ordenarOpcoes, rotuloDoItem, sessaoPresaAoAparelho, textoDoCombinar, textoDoLembrar, type Digitado, type LoginConferido } from "../../domain/navegador-cofre.ts";
import { entradaDigita } from "../../domain/navegador-entrada.ts";
import { ehIdDeRecurso, recursoVale, seletorVale, tamanhoLegivel, type SeletorArquivo } from "../../domain/navegador-recursos.ts";
import { arquivoDosPassos, campoDoElemento, mensagemDoEnsinado, nomeDoArquivoDosPassos, eventoDoClique, gravar, nomeSugerido, novaGravacao, passosDaGravacao, type ElementoNaPagina, type EventoGravado, type Gravacao } from "../../domain/navegador-ensinar.ts";
import { buscarNoCatalogo, ehDoCatalogo } from "../../domain/navegador-catalogo.ts";
import { cursorDe, entregaDaLeitura, lerCursor, paginarArvore, tamanhoDaPagina } from "../../domain/navegador-leitura-paginada.ts";
import { campoEhSecreto, JS_CAMPO_PREENCHIDO, JS_SEGREDO_MARCADO, paginaSemFragmento, redigirArvore, segredoAindaNaPagina, segredoEmAlgumaAba } from "../../domain/navegador-sensivel.ts";
import { redigirDadosSensiveis } from "../../domain/segredos.ts";
import { botPodeAgir, deveriaPausar, ehPerfil, fraseDoPasso, fraseDoPerfil, proximoControle, temChromeVivo, viewportDeQuemAssiste, viewportMudouMuito, type OperacaoControle } from "../../domain/navegador-vista.ts";
import { log } from "../../obs/log.ts";
import type { Escopo } from "../../shared/types.ts";
import { errosDoSchema, type ResultadoChamada } from "../../use-cases/chamar-ferramenta.ts";
import { receberAnexo } from "../../use-cases/anexos.ts";
import { enviarMensagem } from "../../use-cases/enviar-mensagem.ts";
import { pedirAprovacaoComputador } from "../../use-cases/pedir-aprovacao.ts";
import { fecharComResposta, retomarComResposta } from "../../use-cases/responder-decisao.ts";
import { pedirAjudaDoComputador, pedirAPessoa } from "../../use-cases/pedir-a-pessoa.ts";
import { avisarForaDoAr, type LugarDecidido } from "../../use-cases/navegador-lugar.ts";
import { cartaoDaEspera } from "../../use-cases/navegador-mac-desligado.ts";
import { registrarNegacao } from "../../use-cases/registrar-negacao.ts";
import type { Deps } from "../../use-cases/tipos.ts";
import { abaTravou, ehFalhaNavegador, FalhaNavegador, janelaDaFalha, naoChegouAPagina, type AbaMotor, type DialogoNavegador, type FatiaRecurso, type MotorNavegador, type RefLida, type SessaoNavegador, type SnapshotNavegador } from "../navegador/motor-agent-browser.ts";
import type { MacDaPessoa } from "../navegador/mac-da-pessoa.ts";
import { criarZeladorRecursos, type ZeladorRecursos } from "../navegador/zelador-recursos.ts";
import { LIMITES_PADRAO, motivoDaReciclagem, type SituacaoChrome } from "../../domain/navegador-watchdog.ts";
import { inserirCodigo, preencherLogin } from "../navegador/preencher-login.ts";
import { MARCA_FICHA_VIGIA } from "../navegador/vigia-permissoes.ts";
import { turnoPermitido } from "./computadores.ts";
import { retomarAposDevolverNavegador } from "../../use-cases/retomar-apos-devolver.ts";
import { enderecoMalformado, enderecoPermitido } from "../navegador/endereco.ts";
import { BrowserSession, chaveDoDono, donoDaBrowserSession, type DonoBrowserSession, type ExtrasDoContexto } from "../navegador/browser-session.ts";
import { criarFilaPorAba } from "../navegador/fila-por-aba.ts";
import type { EventoCru, TelemetriaNavegador } from "../navegador/telemetria.ts";
import type { CodigoOperacao, DesfechoOperacao, DiagnosticoNavegador } from "../../contracts/navegador-telemetria.ts";
import { abaSegura, desfechoDoResultado, divergenciaDaAba, resumirTelemetria, targetCurto } from "../../domain/navegador-telemetria.ts";
import { ehJanelaDoSite, escolherAlvo, guardavelNaPausa, janelaEmBrancoTransitoria, observarJanelas, registroVazio, temJanelaDoSite, voltaFeita, type OrigemJanela, type RegistroJanelas } from "../../domain/navegador-janelas.ts";
export { enderecoMalformado, enderecoPermitido } from "../navegador/endereco.ts";

/**
 * O portão do navegador do bot (ADR-190), no molde de `computadores.chamar`: catálogo, validade do plano, parada,
 * esquema, controle, aprovação e trilha. O motor (agent-browser) fica atrás de `MotorNavegador`, um por lugar.
 *
 * definido em 2026-11-20 (ADR-190, decisão 3): a classe da ação sai do alvo que o SERVIDOR resolveu da última leitura
 * (papel e nome da referência), nunca do texto do modelo. Referência que não está na última leitura é recusada ("leia de
 * novo"); seletor CSS no clique é resolvido pelo texto do elemento na página e conta como botão (o pior caso).
 * XUM-57 (definido em 2026-12-07): a mesma classe vale pelos quatro caminhos até um elemento. O seletor CSS e a busca
 * (`navegador_procurar`) são resolvidos em TODOS os elementos que casam (o mais grave decide), o pixel pelo elemento sob
 * o ponto (quadro de outro site é opaco: pior caso), e `navegador_avaliar` só roda leitura (`navegador-script-leitura`).
 *
 * Estado em memória por bot (vista, controle, última leitura): um reinício volta tudo a "desligado" e o próximo comando
 * religa o Chrome com o perfil persistente (logins guardados).
 */
type Dentro = <T>(escopo: Escopo, fn: (d: Deps) => Promise<T>) => Promise<T>;

export type OpcoesNavegadores = {
  dentro: Dentro;
  /** O motor de cada lugar; null = o navegador não roda ali agora (as ferramentas respondem indisponível com o motivo). */
  motor(lugar: LugarNavegador, escopo: Escopo): MotorNavegador | null;
  /**
   * Onde o navegador de cada bot roda agora (ADR-190, decisão 5; `navegador-lugar` nos use-cases): decidido a cada chamada
   * do bot e a cada "ligar" da pessoa, dentro da transação dela. Ausente = sempre o nod.
   */
  /** `turnoId` (ADR-208): o turno que pede, ou null (a pessoa abriu o painel): o Chrome da pessoa só vale num turno dela. */
  lugarDe?(d: Deps, escopo: Escopo, agenteId: string, turnoId: string | null): Promise<LugarDecidido>;
  /**
   * NOD-502: o lugar espera o aparelho que está só reconectando (`aparelho_reconectando`): o portão sai da transação,
   * espera até `esperaReconexaoMs` o Mac/PC voltar a puxar o navegador (true = voltou) e refaz a chamada uma vez. Ausente =
   * responde a espera na hora, como antes.
   */
  aguardarAparelho?(escopo: Escopo, ms: number): Promise<boolean>;
  /** NOD-502: quanto o portão espera o aparelho reconectar (padrão ESPERA_RECONEXAO_MS, 30 s; os testes passam menos). */
  esperaReconexaoMs?: number;
  /**
   * O navegador espera o Mac: o cartão da conversa (K1 no pedido pela conversa, a pergunta M2/J1 na rotina) e a instrução
   * que o bot lê no lugar da padrão (padrão: `cartaoDaEspera`). Uma vez por turno.
   */
  cartaoDaEspera?(d: Deps, plano: PlanoTurno): Promise<string | null>;
  /** A linha "A vm-sp estava fora do ar às HH:MM. Fiz no nod." (padrão: `avisarForaDoAr`). */
  avisarForaDoAr?(d: Deps, agenteId: string, maquina: { id: string; nome: string }): Promise<void>;
  /** Por que o motor do lugar está fora (a frase que o bot lê). */
  motivoIndisponivel?: string;
  /** O plano oferece as navegador_* (algum lugar pode rodar o Chrome: o nod, ou as máquinas pela ponte). Ausente = o motor do nod. */
  algumLugar?(): boolean;
  cifrar(s: string): string;
  decifrar(s: string): string;
  /** XUM-67: o zelador de recursos (padrão: `criarZeladorRecursos`); o teste passa um com relógio próprio. */
  zelador?: ZeladorRecursos;
  /** XUM-67, NOD_NAVEGADOR_MEMORIA_MAX_MB: o teto de memória (PSS) de um Chrome de bot (padrão 1,5 GB). */
  memoriaMaxBytes?: number;
  /** XUM-67: a fração de memória livre do host (padrão: os.freemem / os.totalmem, ligado no compor). */
  memoriaLivreDoHost?: () => number;
  /** NOD_NAVEGADORES_MAX: Chromes vivos ao mesmo tempo no servidor (ADR-190, decisão 8; padrão 4). */
  max?: number;
  agora?: () => number;
  /**
   * Bug do "Entrar eu mesmo" (02/12): de quanto em quanto tempo o nod cutuca o Chrome de quem espera a pessoa (pedido aberto
   * ou ela no controle), para o daemon do agent-browser não fechá-lo por ociosidade (padrão MANTER_VIVO_MS, 4 min).
   */
  manterVivoMs?: number;
  /** D2 C e D8: quanto o anel fica no alvo antes do clique (padrão MS_MIRAR_ANTES, 300 ms; os testes passam 0). */
  msMirar?: number;
  /** Quanto o nod espera antes de conferir de novo um CAPTCHA visto (o do Cloudflare às vezes passa sozinho; padrão MS_DESAFIO_CONFERIR, os testes passam 0). */
  msDesafio?: number;
  /** O intervalo das conferências do título depois de abrir uma página que voltou sem título (padrão 1 s; os testes passam 0). */
  msCarregar?: number;
  /** XUM-82: quanto esperar a página assentar antes de conferir o login depois dos cookies (padrão 1,5 s; testes 0). */
  msConferirLogin?: number;
  /** A vista de um bot mudou (estado, controle, abas, passo): o canal ao vivo manda a vista e o SSE avisa a web. */
  aoMudar?(escopo: Escopo, vista: VistaNavegador): void;
  /**
   * NOD-507: a vista ao vivo pede um quadro novo da aba de agora (o canal reabre o stream; o agent-browser manda o quadro
   * da página atual ao conectar). Ninguém assistindo: nada.
   */
  renovarVista?(escopo: Escopo, agenteId: string): void;
  /**
   * XUM-15: o print da aba de agora sai já, antes de trazer a aba e abrir o pedido (no Mac, as duas idas à fila andam
   * juntas); a vista ao vivo o mostra quando o pedido chega. Ausente: nada.
   */
  adiantarImagem?(escopo: Escopo, agenteId: string): void;
  /** O executor vivo (o da retomada do turno e da mensagem "Ensinei: …"); ausente = catcher. */
  executor?: () => Executor;
  /**
   * XUM-70: a telemetria da sessão (geração, aba, target, reconciliação, operações, reconexão e recuperação). Ausente =
   * nada é medido (os testes antigos não passam).
   */
  telemetria?: TelemetriaNavegador;
  /** Costura de teste: fecha o pedido aberto com a frase e retoma o turno (padrão: fecharComResposta + retomarComResposta). */
  retomarPedido?: (escopo: Escopo, decisaoId: string, texto: string) => Promise<void>;
  /** Costura de teste: retoma o turno que esbarrou no navegador com a pessoa (padrão: retomarAposDevolverNavegador). */
  retomarDevolvido?: (escopo: Escopo, turnoId: string, automatico: boolean) => Promise<void>;
  /** Costura de teste: a mensagem da pessoa com o arquivo anexado (padrão: anexo + enviarMensagem na conversa do bot). */
  mandarMensagem?: (d: Deps, p: MensagemDaPessoa) => Promise<void>;
  /** Costuras de teste: os casos de uso que criam a decisão (padrão: os reais; login e código usam o pedido de ajuda). */
  pedirAprovacao?: typeof pedirAprovacaoComputador;
  pedirAPessoa?: typeof pedirAPessoa;
  /**
   * O app do Mac da pessoa (ADR-177, L): o 1Password, o Bitwarden, os cookies do Chrome e o Touch ID, pela fila da
   * máquina. Ausente = só o cofre do nod e a confirmação comum.
   */
  mac?: MacDaPessoa;
  /** A máquina onde o navegador de um lugar remoto roda (o Mac do lugar "mac"): preencher no próprio Mac quando é o mesmo. */
  maquinaDoLugar?(lugar: LugarNavegador, escopo: Escopo): string | null;
};

export type { LugarDecidido };

/** XUM-51 (P2): a leitura guardada para o cursor e o diff (a árvore já redigida, nunca o valor de campo protegido). */
type LeituraGuardada = {
  snapshotId: string;
  navigationGeneration: number;
  url: string;
  identidade: string;
  geracao: number;
  refs: BrowserSession["refs"];
  arvore: string;
  paginas: string[];
  entregues: Set<number>;
  /** Uma ação rodou depois desta leitura: as partes que faltam podem não ser mais a página de agora. */
  acaoDepois: boolean;
  /** `saidasDoBot` na hora da leitura: o controle saiu do bot depois dela (a pessoa mexeu) e o resto pode ter mudado. */
  saidas: number;
  /** A leitura tinha uma janela do site aberta (alert, confirm, prompt): a próxima vem inteira, nunca como diff. */
  comDialogo: boolean;
};

type Estado = {
  escopo: Escopo;
  vista: VistaNavegador;
  /** Fonte única da aba, target, URL, geração e referências em que o bot opera. */
  sessao: BrowserSession;
  /**
   * XUM-51 (P2): a última leitura entregue ao bot, a base do diff da próxima e a fonte das partes pedidas por cursor.
   * Vale enquanto `refs` for o mesmo objeto que a sessão guarda (geração e leitura de então) e nenhuma ação rodou depois.
   */
  leitura: LeituraGuardada | null;
  /** Um input de arquivo interceptado no último clique: vale nesta URL e geração da sessão, por SELETOR_ARQUIVO_TTL_MS e uma vez só (XUM-58). */
  seletorArquivo: SeletorArquivo | null;
  /**
   * XUM-69: a última página http(s) em que o bot esteve (abriu ou leu). O Chrome que cai e volta sozinho reabre em
   * about:blank sem as abas; com esta URL a leitura diz `navegador_reiniciou` em vez de "a página pode estar carregando".
   */
  ultimaPagina?: string | null;
  /**
   * XUM-69: a aba ativa cujo processo caiu (a URL dela). Enquanto marcada, ler, ver e agir respondem `aba_travou` na hora,
   * sem esperar o prazo de 30 s de cada comando; reabrir (abrir, trocar de aba, recarregar) tira a marca.
   */
  abaTravada?: string | null;
  /**
   * XUM-58: os downloads e PDFs deste bot (o id é o handle). A ACL é o próprio estado: ele é de uma pessoa num tenant
   * (`estadoDe` recusa outra), e a rota ainda confere a dona do bot. `lugar` = onde o arquivo está (o motor que o lê).
   */
  recursos: Map<string, { recurso: RecursoArquivoNavegador; lugar: string; onde: LugarNavegador }>;
  /** L3: a URL em que o nod pôs um segredo; enquanto a página não muda, leitura, print e eval travam. */
  urlDoSegredo: string | null;
  /** As páginas (URL sem fragmento) em que o nod já pôs um segredo: voltar a uma delas com o campo cheio religa a trava (QA-210). */
  paginasComSegredo: Set<string>;
  /** O Chrome deste bot conta no limite de vivos. */
  vivo: boolean;
  /** D0: as URLs das abas quando o Chrome pausou; `retomar` as reabre. */
  abasGuardadas: string[];
  /** T: a gravação em curso (só com a pessoa no controle) e o campo em que ela digita agora (rótulo, nunca o valor). */
  gravacao: Gravacao | null;
  parou: GravacaoNavegador["parou"];
  campo: { campo: string; protegido: boolean } | null;
  /** T: a última gravação descartada, guardada até `ate` para o Desfazer. */
  descartada: { gravacao: Gravacao; ate: number } | null;
  /** O lugar espera (Mac desligado, máquina travada): a vista mostra a causa até o lugar voltar a rodar. */
  esperando: boolean;
  /** A máquina cujo "fora do ar" já foi avisado na conversa (uma linha por queda). */
  desvioAvisado: string | null;
  /** L: o host da aba quando o cartão de login foi montado (o preenchimento confere que a página não mudou de site). */
  loginHost: string | null;
  /** Bug do "Entrar eu mesmo" (02/12): a página do login quando o cartão foi montado; a aba perdida (about:blank) volta a ela. */
  loginUrl: string | null;
  /** A última vez que o nod cutucou o Chrome de quem espera a pessoa (`manterVivos`). */
  cutucadoEm: number;
  /** 2026-11-23: o último site (fora do login do Google) em que o bot esteve: o do "Entrar com o Google" que o Google recusou. */
  siteAntesDoGoogle: string | null;
  /** L2: o preenchimento em segundo plano (o Mac pede o Touch ID ou o Keychain). */
  loginEmCurso: Promise<void> | null;
  /** L5: o que a pessoa digita no login "Entrar eu mesmo", só em memória e cifrado, até `ate`. */
  captura: Captura | null;
  /** A3: o último texto que o BOT preencheu e em que página (a citação do cartão de envio). Nunca o que a pessoa digita. */
  ultimoTexto: { url: string; texto: string } | null;
  /**
   * XUM-82: o alvo que falhou como inválido nesta URL e quantas vezes seguidas (o mesmo botão por papel e nome). Revisão:
   * vale só no turno em que falhou e zera quando uma ação num alvo dá certo (senão o botão ficava preso para sempre).
   */
  falhaDoAlvo: { url: string; chave: string; vezes: number; turnoId: string } | null;
  /**
   * O tamanho do Chrome que acompanha quem assiste (emenda de 2026-11-20, item 4): `pedido` é o último que a web pediu
   * (fica com ninguém assistindo), `aplicado` o que o Chrome de agora já tem (null = o padrão de quando ligou).
   */
  tamanho: { pedido: { w: number; h: number } | null; aplicado: { w: number; h: number } | null; mudando: boolean };
  /** D3, 5 e N4: o turno que mexeu por último e o último passo dele; o turno acabado põe a vista em "terminou". */
  turnoId: string | null;
  /**
   * Revisão do PR #569 (XUM-89): os turnos de todas as conversas e tarefas que mexeram no navegador e ainda não se sabe se
   * acabaram. A vista só vai a "terminou" (e o Chrome só cede a vaga) quando o último deles acaba, não o de quem mexeu por
   * último: com duas conversas, o fim de uma não fecha o Chrome da outra no meio do trabalho.
   */
  turnosAtivos: Set<string>;
  ultimoPasso: PassoNavegador | null;
  /** A URL em que o nod já entregou um CAPTCHA à pessoa: se ela devolve na mesma página, o bot segue (sem entregar de novo). */
  desafioEm: string | null;
  /**
   * O controle assumido à mão (2026-11-22): quando a pessoa assumiu, quando mexeu por último (o controle volta sozinho
   * depois de DEVOLVE_SOZINHO_MS parado) e o turno do bot que esbarrou no navegador com ela (retomado quando volta).
   */
  assumidoEm: number | null;
  entradaPessoaEm: number | null;
  turnoEsperando: string | null;
  /** XUM-65: as janelas que o site abriu (popup, OAuth), com a aba de origem; e quem abre a próxima aba (o nod ou o site). */
  janelas: RegistroJanelas;
  origemProxima: OrigemJanela;
  /** XUM-65: a janela do site abriu ou fechou desde o último resultado; o próximo resultado de ferramenta conta ao bot. */
  janelaPendente: { tipo: "abriu"; id: string } | { tipo: "fechou"; voltouPara: string | null } | null;
  /** XUM-65: a janela do site que o aviso "Janela nova" da vista descreve. */
  avisoJanela: string | null;
  /**
   * XUM-65 (revisão): as ferramentas do bot em curso e a reconciliação que o stream disparou (`seguirJanela`). Uma não
   * corre por dentro da outra: a ferramenta espera a reconciliação acabar e a que chega no meio de uma ferramenta fica
   * para o fim dela (`seguirDepois`), senão a troca de aba cairia entre o alvo resolvido e o clique.
   */
  ferramentasEmCurso: number;
  seguindo: Promise<void> | null;
  seguirDepois: boolean;
  /** XUM-60: quantas vezes o controle saiu do bot. O lote compara antes e depois de cada passo: assumir e devolver no meio
   * de um passo deixa o controle "bot" de novo, mas a página que os passos seguintes supunham já não é a mesma. */
  saidasDoBot: number;
  /** XUM-89: o nome de cada contexto que usa o navegador (a tarefa pelo título; a conversa), para a vista dizer de quem é a aba. */
  rotulos: Map<string, RotuloDaAba>;
  /**
   * XUM-89 (medido no Chromium real): as refs (`@eN`) moram no daemon e valem para o último snapshot, de qualquer aba. A
   * chave do contexto cuja leitura está lá agora (null = ninguém, ou o Chrome fechou).
   */
  refsDoDaemon: string | null;
  /**
   * XUM-89: do contexto da frente, a ref da leitura dele → a ref do daemon, depois que outra conversa leu no meio e o
   * portão releu a aba dele. null = o daemon tem a leitura dele mesmo (a ref vale como está).
   */
  traducaoRefs: Map<string, string> | null;
  /** XUM-89: as opções da última leitura do contexto da frente, para reler igual na tradução. */
  opcoesDaLeitura: { soInterativos: boolean; dentro?: string } | null;
};

type RotuloDaAba = NonNullable<AbaNavegador["de"]>;

/** L5: o usuário e a senha que a pessoa digitou (cada um cifrado), o campo em que ela está e a URL de quando começou. */
type Captura = { host: string; url: string; ate: number; campo: "usuario" | "senha" | null; usuario: string | null; senha: string | null; tudo: { usuario: boolean; senha: boolean }; ofertada: boolean };

/** A mensagem que a pessoa manda ao salvar uma tarefa ensinada (T3). */
export type MensagemDaPessoa = { agenteId: string; texto: string; arquivo: { nome: string; conteudo: string } };

/**
 * A ação pendente de aprovação, cifrada no item da decisão: roda como foi aprovada. `touchId` (A1, ADR-177): pagar pede o
 * Touch ID do Mac antes de rodar, por qualquer caminho que a aprovação venha (pílula, conversa, celular). `lembrar` (A3):
 * o destino visto na página que o "Não perguntar de novo" grava. `combinar` (A2): o teto ou o destino de antemão.
 */
type AcaoPendente =
  | { tipo?: "ferramenta"; agenteId: string; turnoId: string; ferramenta: NomeFerramentaNavegador; argumentos: Record<string, unknown>; touchId?: boolean; pergunta?: string; lembrar?: { host: string; destino: string };
    /** XUM-65 (revisão): a aba em que a pessoa viu a pergunta; a ação aprovada não roda noutra (o popup que abriu no meio). */
    abaId?: string }
  | { tipo: "combinar"; agenteId: string; turnoId: string; host: string; ateCentavos: number | null; destino: string | null; touchId: boolean; pergunta: string };

/** O conteúdo de uma ferramenta que rodou, antes de virar JSON. */
type Saida = { conteudo: Record<string, unknown>; imagem?: string; isError?: boolean };
type Contexto = { escopo: Escopo; plano: Pick<PlanoTurno, "turnoId" | "agenteId" | "conversaId" | "trabalhoId" | "pastaDoBot" | "orcamento">; est: Estado; motor: MotorNavegador; modo: "manual" | "automatico" | "total"; liberacoes: LiberacoesNavegador;
  /** XUM-52: a reconciliação que o portão acabou de fazer; o efeito de leitura a reaproveita em vez de repetir. */
  reconciliada?: { abas: readonly AbaMotor[]; religou: boolean };
  /** XUM-51 (P2, revisão): passo de um script; o resultado do lote pode ser cortado pelo teto do turno. */
  emScript?: boolean;
  /** XUM-69: a sonda do clique já rodou neste passo (antes da caixa do destaque); o efeito não repete. */
  sondado?: boolean };

export const JS_INTERCEPTAR_FILE_CHOOSER = `(() => { if (window.__nodFileChooserArmado) return true; window.__nodFileChooserArmado = true; window.__nodFileChooser = null; document.addEventListener('click', (e) => { const a = e.target instanceof Element ? e.target.closest('input[type="file"]') : null; if (!a) return; e.preventDefault(); e.stopImmediatePropagation(); document.querySelectorAll('[data-nod-filechooser]').forEach((x) => x.removeAttribute('data-nod-filechooser')); a.setAttribute('data-nod-filechooser', 'pronto'); window.__nodFileChooser = { alvo: '[data-nod-filechooser="pronto"]' }; }, true); return true; })()`;
export const JS_LER_FILE_CHOOSER = `(() => { const r = window.__nodFileChooser || null; window.__nodFileChooser = null; return r; })()`;

const MAX_PADRAO = 4;

/**
 * Bug do "Entrar eu mesmo" (02/12, relato do Marlon com o Chico na Orgo): o daemon do agent-browser fecha o Chrome do bot
 * depois de AGENT_BROWSER_IDLE_TIMEOUT_MS (10 min) sem comando. Medido em 2026-12-02 (agent-browser 0.43.0, Chromium 1243):
 * comandos e a entrada da pessoa pelo stream contam; a vista aberta sem mexer não conta (o Chrome caiu no prazo com o stream
 * conectado). Enquanto o bot espera a pessoa (o cartão de login, um pedido de ajuda, ela no controle), nenhum comando chega:
 * o Chrome caía com a página do login, e o "Entrar eu mesmo" mostrava um Chrome novo em about:blank. Um `url` a cada 4 min
 * (o varredor passa a cada minuto) o mantém vivo, no servidor e na máquina da pessoa (a operação já existe no app).
 */
const MANTER_VIVO_MS = 4 * 60_000;
/** definido em 2026-11-20 (T): o Desfazer da gravação descartada vale 10 s. */
export const DESFAZER_DESCARTE_MS = 10_000;
/** definido em 2026-11-20 (D0): reabrir mais que isto de abas ao retomar pesa mais do que ajuda. */
const ABAS_GUARDADAS_MAX = 10;
/** As frases que retomam o turno que esperava a pessoa (login, captcha, ajuda). */
export const RETOMADA = {
  devolver: "Terminei no navegador e devolvi o controle. Leia a página de novo (navegador_ler) e continue.",
  resolver: "Resolvi o que você pediu no navegador. Leia a página de novo (navegador_ler) e continue.",
} as const;
const TAB_ID = /^t[1-9]\d{0,8}$/;
/** definido em 2026-11-20 (ADR-190): `navegador_rodar_script` roda até 20 passos, parando no primeiro erro. */
const PASSOS_MAX = 20;
/** definido em 2026-11-20: o resultado de `navegador_avaliar` volta com até 4000 caracteres (contrato). */
const AVALIAR_MAX = 4_000;
/** definido em 2026-11-20: o texto da página inteira cabe no orçamento do proxy, que corta e guarda o resto (ler_mais). */
const TEXTO_MAX = 200_000;
/** Resultados de ações aprovadas esperando o turno que as pediu (entregues uma vez). */
const RESULTADOS_MAX = 200;
const PAPEIS_DE_ACAO_NO_CSS = "button";
/**
 * XUM-57: o rótulo do alvo que o servidor não vê (quadro de outro site sob o pixel, página que não respondeu). Vira a
 * pergunta da aprovação ("Clicar numa área que o nod não consegue ler no site?").
 */
export const ROTULO_OPACO = "Clicar numa área que o nod não consegue ler";

/** XUM-57: o que o bot lê quando `navegador_avaliar` recusa um script que não é só leitura. */
const INSTRUCAO_SO_LEITURA = "navegador_avaliar só roda JavaScript que lê a página. Para clicar, preencher, enviar ou navegar, use navegador_clicar, navegador_preencher, navegador_tecla ou navegador_abrir (que passam pela aprovação). Para ler, reescreva com métodos de leitura (querySelectorAll, map com x => …, innerText, getAttribute) sem gravar em propriedade nem chamar função do site.";

/** Ferramentas que não entram num script (nem script dentro de script). */
const FORA_DO_SCRIPT: ReadonlySet<string> = new Set(["navegador_buscar", "navegador_usar", "navegador_rodar_script", "navegador_entrar", "navegador_pedir_ajuda", "navegador_tarefa_ensinada", "navegador_combinar"]);
/** ADR-166: o bot em só leitura navega e lê; o que muda a página (clicar, preencher, enviar) é negado. */
const PERMITIDAS_EM_SO_LEITURA: ReadonlySet<string> = new Set([...NAVEGADOR_SO_LEITURA, "navegador_abrir", "navegador_rolar", "navegador_historico", "navegador_abas", "navegador_usar", "navegador_entrar", "navegador_pedir_ajuda", "navegador_quadro"]);
/** O que mostra o conteúdo da página: trava com segredo na página (L3). */
const LEEM_A_PAGINA: ReadonlySet<string> = new Set(["navegador_ler", "navegador_ver", "navegador_texto", "navegador_obter", "navegador_avaliar", "navegador_estilos", "navegador_pdf"]);
/** O que pode mudar de página: as referências antigas deixam de valer. */
const NAVEGAM: ReadonlySet<string> = new Set(["navegador_abrir", "navegador_historico", "navegador_abas", "navegador_quadro"]);
/** XUM-65: o que pode abrir (ou fechar) uma janela do site: depois delas o portão confere as abas uma vez. */
const PODEM_ABRIR_JANELA: ReadonlySet<string> = new Set(["navegador_clicar", "navegador_tecla", "navegador_pixel", "navegador_procurar"]);
/** QA XUM-65: o que só lê a página continua depois de a janela do site mudar a aba; o resto não roda na aba nova. */
const SO_LEITURA: ReadonlySet<string> = new Set(NAVEGADOR_SO_LEITURA);


/**
 * definido em 2026-11-20: `navegador_avaliar` não lê campo protegido, cookie nem armazenamento, e não manda nada para
 * fora da página. Defesa por texto (o JS pode ofuscar): a trava de verdade é o segredo na página (L3) e o perfil cifrado.
 */
const EVAL_PROIBIDO = /cookie|localStorage|sessionStorage|indexedDB|password|senha|credential|\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|navigator\.clipboard|window\.open|\bimport\s*\(|document\.write/i;

const ehRef = (alvo: string) => /^@?e\d+$/.test(alvo.trim());
const ref = (alvo: string) => alvo.trim().replace(/^@/, "");
/** O alvo é um campo protegido: a ref da última leitura com nome de senha/cartão/código, ou um seletor que diz password. */
function alvoSecreto(est: { sessao: Pick<BrowserSession, "refs"> }, alvo: string): boolean {
  if (!alvo) return false;
  if (!ehRef(alvo)) return /password|senha|cc-number|cc-csc|one-time-code/i.test(alvo);
  const r = est.sessao.refs?.[ref(alvo)];
  return r !== undefined && campoEhSecreto({ papel: r.papel, nome: r.nome });
}
const hostDe = (url: string) => { try { return new URL(url).hostname; } catch { return ""; } };
/**
 * L5: o campo do login em que a pessoa digita. Senha = type=password ou autocomplete de senha; o código de uso único e o
 * cartão (outros campos protegidos) nunca são capturados; um campo de digitar comum é o usuário.
 */
function campoDoLogin(el: ElementoNaPagina | null): "usuario" | "senha" | null {
  if (!el?.editavel) return null;
  if (el.tipo === "password" || /^(current-password|new-password)/.test(el.autocomplete ?? "")) return "senha";
  return campoEhSecreto({ papel: el.papel, nome: el.rotulo || el.nome, tipo: el.tipo, autocomplete: el.autocomplete }) ? null : "usuario";
}
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** definido em 2026-11-20 (D2 C, D8): o anel aparece no alvo 300 ms antes do clique. */
export const MS_MIRAR_ANTES = 300;
/**
 * definido em 2026-11-20 (prova real: o DuckDuckGo abriu um CAPTCHA, o modelo viu no print e pediu no chat, sem
 * navegador_pedir_ajuda, e a tela não ficou azul): depois de abrir, ler, ver, clicar ou apertar uma tecla, o nod confere se
 * a página mostra uma verificação de humano e, se mostra, entrega o navegador à pessoa ele mesmo, com o pedido de ajuda
 * na conversa (o mesmo de navegador_pedir_ajuda). Só o que se vê conta: o reCAPTCHA invisível de um formulário não
 * dispara (quadro de 40 px ou mais, visível). O texto só conta em página curta, para um artigo sobre CAPTCHA não disparar.
 *
 * XUM-74: numa avaliação só, devolve todos os sinais tipados da página: `captcha` (qual: recaptcha, hcaptcha, turnstile,
 * texto), `codigo` (um campo de código de uso único: `autocomplete=one-time-code`, as caixinhas de um dígito, um rótulo
 * forte como MFA/OTP/autenticador, ou um campo curto rotulado como código, fora de cupom/CEP/busca) e `permissoes` (o registro da
 * vigia de início de página, `vigia-permissoes.ts`, lido pela ficha que o motor põe no lugar da marca; sem a troca, não lê). A leitura é conferida por `lerSinaisDaPagina` (domínio).
 */
export const DETECTAR_DESAFIO = `(() => {
  const ve = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width >= 40 && r.height >= 40 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.1; };
  let captcha = null;
  for (const f of document.querySelectorAll("iframe")) {
    const src = f.src || "";
    if (/size=invisible/.test(src) || !ve(f)) continue;
    if (/recaptcha\\/(api2|enterprise)\\/(anchor|bframe)/.test(src)) { captcha = "recaptcha"; break; }
    if (/hcaptcha\\.com/.test(src)) { captcha = "hcaptcha"; break; }
    if (/challenges\\.cloudflare\\.com/.test(src)) { captcha = "turnstile"; break; }
    if (/captcha/i.test(src)) { captcha = "outro"; break; }
  }
  const t = (document.body && document.body.innerText || "").slice(0, 6000);
  if (!captcha && t.length < 6000 && /bots use DuckDuckGo too|I'm not a robot|I am not a robot|n[ãa]o sou um rob[ôo]|verify (that )?you('re| are) (a )?human|confirm (that )?(this search was made by|you('re| are)) a human|prove you('re| are) (a )?human|verifique se voc[êe] [ée] (um )?humano|complete the security check/i.test(t)) captcha = "texto";
  const vis = (e) => !e.disabled && !e.readOnly && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const campos = [...document.querySelectorAll("input")].filter(vis);
  const tipo = (e) => (e.getAttribute("type") || "text").toLowerCase();
  const rot = (e) => [e.name, e.id, e.getAttribute("aria-label"), e.getAttribute("placeholder"), e.labels && e.labels[0] ? e.labels[0].innerText : ""].join(" ").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase();
  const deTexto = (e) => ["text", "tel", "number", ""].includes(tipo(e));
  const fora = /cupom|coupon|promo|desconto|discount|voucher|gift|presente|cep|zip|postal|cpf|cnpj|search|busca|produto|product/;
  const forte = /\\b(otp|2fa|mfa|totp)\\b|one.?time|verification code|authenticator|autenticador|two.?factor|dois fatores|2.?step|duas etapas|codigo de (verificacao|seguranca|confirmacao|acesso)/;
  const fraco = /token|sms|verif|security code|autentica|codigo|code/;
  const curto = (e) => (e.maxLength >= 4 && e.maxLength <= 10) || /numeric/.test(e.inputMode || "");
  const unitarios = campos.filter((e) => deTexto(e) && e.maxLength === 1);
  const codigo = campos.some((e) => /one-time-code/.test((e.getAttribute("autocomplete") || "").toLowerCase()))
    || (unitarios.length >= 4 && unitarios.length <= 8)
    || campos.some((e) => deTexto(e) && !fora.test(rot(e)) && (forte.test(rot(e)) || (curto(e) && fraco.test(rot(e)))));
  const F = "${MARCA_FICHA_VIGIA}";
  let reg = null;
  if (F.indexOf("__nod_") !== 0 && window.Geolocation && navigator.geolocation) { try { reg = Reflect.apply(Geolocation.prototype.getCurrentPosition, navigator.geolocation, [F]); } catch {} }
  const permissoes = Array.isArray(reg) ? reg.slice(-5).map((p) => ({ tipo: String(p && p.tipo), estado: String(p && p.estado) })) : [];
  return { captcha, codigo, permissoes };
})()`;
export const MS_DESAFIO_CONFERIR = 2500;
/**
 * NOD-502 (definido em 2026-11-30): quanto o portão espera o navegador do Mac/PC que só está reconectando antes de responder
 * "espera" ao bot. O laço do app tenta de novo em segundos (backoff até 30 s); 30 s cobre o tropeço sem segurar o turno.
 */
export const ESPERA_RECONEXAO_MS = 30_000;
/** XUM-82: as ferramentas que agem num alvo da página (a falha repetida do mesmo alvo para na terceira). */
const AGEM_NO_ALVO: ReadonlySet<string> = new Set(["navegador_clicar", "navegador_preencher", "navegador_digitar", "navegador_selecionar", "navegador_marcar", "navegador_passar_mouse"]);
/** Depois destas, a página pode ter virado um CAPTCHA (ou o bot pode tê-lo visto). */
const CONFEREM_DESAFIO: ReadonlySet<string> = new Set(["navegador_abrir", "navegador_ler", "navegador_ver", "navegador_clicar", "navegador_tecla", "navegador_procurar", "navegador_historico"]);
export const INSTRUCAO_DO_DESAFIO = "A página mostra uma verificação de humano (CAPTCHA). O nod já passou o navegador para a pessoa, com o pedido na conversa: não peça no chat nem tente resolver. Encerre o turno; ela devolve e você continua.";
/** As ferramentas cujo alvo a pessoa vê na imagem: o passo leva a caixa dele (o cursor com o nome e o anel, D2 C). */
/**
 * O que baixar e PDF devolvem ao bot (QA-205): o arquivo fica na pasta do navegador, fora dos Arquivos do bot e da
 * conversa, até o TODO de levar o arquivo aos Arquivos sair. Sem isso o bot conta à pessoa que guardou onde ela não vê.
 */
/**
 * XUM-58: o que baixar e PDF devolvem quando o arquivo virou recurso. A pessoa baixa pelo botão do painel; o bot envia a um
 * site pelo id. Não vai aos Arquivos do bot nem à conversa (anexo público só por ação explícita).
 */
export const ARQUIVO_COMO_RECURSO = "O arquivo ficou guardado no navegador do bot por 24 h, com o id acima. A pessoa já pode baixá-lo pelo botão Baixar no painel do navegador. Para enviá-lo a um site, use navegador_enviar_arquivo com arquivos: [id]. Ele não está nos Arquivos do bot nem na conversa: não diga que está.";
/** definido em 2026-12-07 (XUM-58): o estado lembra até 50 recursos por bot (o mesmo teto do disco, RECURSOS_POR_BOT). */
const RECURSOS_NA_MEMORIA = 50;
/** O lugar de um recurso: o motor que o lê (o servidor, o aparelho da pessoa ou uma máquina dela). */
export function chaveDoLugar(l: LugarNavegador): string {
  return l.tipo === "maquina" ? `maquina:${l.maquinaId}` : l.tipo;
}
export const ARQUIVO_SO_NO_NAVEGADOR = "O arquivo ficou na pasta do navegador do bot: dá para enviá-lo a um site com navegador_enviar_arquivo, mas ele ainda não aparece nos Arquivos do bot nem dá para anexá-lo na conversa. Não diga à pessoa que ele está nos Arquivos.";

const FERRAMENTAS_COM_ALVO_NA_TELA: ReadonlySet<string> = new Set(["navegador_clicar", "navegador_preencher", "navegador_digitar", "navegador_selecionar", "navegador_marcar", "navegador_passar_mouse", "navegador_baixar", "navegador_enviar_arquivo", "navegador_rolar"]);

function tipoDoPasso(ferramenta: string): PassoNavegador["tipo"] {
  if (ferramenta === "navegador_clicar" || ferramenta === "navegador_procurar" || ferramenta === "navegador_pixel") return "clicar";
  if (ferramenta === "navegador_preencher" || ferramenta === "navegador_digitar" || ferramenta === "navegador_tecla") return "digitar";
  if (ferramenta === "navegador_rolar") return "rolar";
  if (ferramenta === "navegador_esperar") return "esperar";
  if (ferramenta === "navegador_ler" || ferramenta === "navegador_texto" || ferramenta === "navegador_ver") return "ler";
  return "mirar";
}

const abaDaVista = (a: { id: string; titulo: string; url: string; ativa: boolean }): AbaNavegador => ({ ...a, carregando: false, inseguro: a.url.startsWith("http:") });

/** As instruções fixas que o bot lê. */
/** XUM-60: a pessoa assumiu e devolveu enquanto um passo do lote rodava; os passos seguintes não rodam. */
const CONTROLE_MUDOU = { estado: "controle_mudou", instrucao: "A pessoa mexeu no navegador durante o script e já o devolveu. Os passos seguintes não rodaram; leia a página de novo antes de seguir." };
const AGUARDANDO_PESSOA = { estado: "aguardando_pessoa", instrucao: "O navegador espera a pessoa resolver o pedido que você fez a ela (login, ajuda ou aprovação). Nada foi executado. Encerre o turno e aguarde; quando ela resolver, você continua." };
/**
 * A pessoa assumiu o navegador à mão (revisto em 2026-11-22, teste do dono): a frase dupla de antes ("está com o navegador
 * (ou ele espera um passo dela)") fez a Ada dizer "provavelmente uma verificação do site". Agora diz o que aconteceu e o
 * que vem depois; adiantar o resto por outro caminho segue permitido (decisão do dono: ler por fora não faz mal).
 */
const PESSOA_NO_CONTROLE = { estado: "pessoa_no_controle", instrucao: "A pessoa assumiu o controle do navegador. Nada foi executado nele. Adiante o que não depende do navegador, se houver, e termine o turno dizendo em uma frase o que falta fazer nele. Quando ela devolver (ou depois de alguns minutos sem ela mexer), você é retomada automaticamente e continua daqui." };
/** O controle assumido à mão volta sozinho ao bot depois deste tempo sem a pessoa mexer (como o OpenMausBot, no modo "manter"). */
export const DEVOLVE_SOZINHO_MS = 5 * 60_000;
/** A pílula avisa ("volta para a Ada em 1 min") este tempo antes. */
export const AVISO_DEVOLVE_MS = 60_000;
/**
 * XUM-89: a pessoa está no navegador (no controle, num pedido aberto ou gravando) com a aba de OUTRA conversa ou tarefa
 * deste bot na frente. O agent-browser opera na aba ativa, e trocar de aba agora tiraria a página da frente dela. Nada de
 * "Encerrar": quando ela devolve (ou o controle volta sozinho), esta conversa segue na aba dela.
 */
const PESSOA_EM_OUTRA_ABA = { estado: "pessoa_em_outra_aba", instrucao: "A pessoa está usando o navegador agora, na aba de outra conversa ou tarefa deste bot. Nada foi executado. Adiante o que não depende do navegador e tente de novo em 1 ou 2 minutos; a sua aba continua guardada. Não peça para ela encerrar nada." };
/** Revisão do PR #569: quantos turnos (de todas as conversas e tarefas do bot) o navegador lembra para saber se terminou. */
const TURNOS_ATIVOS_MAX = 32;
/** XUM-89: outra conversa deste bot está numa aba anônima (XUM-66) que ainda trabalha; trocar o perfil fecharia a página dela. */
const ANONIMA_DE_OUTRA = { estado: "anonima_de_outra_conversa", instrucao: "Outra conversa deste bot está usando o navegador numa aba anônima agora. Nada foi executado. Adiante o que não depende do navegador e tente de novo em 1 ou 2 minutos." };
/** XUM-89: trocar de perfil fecha o Chrome inteiro, e outra conversa deste bot tem aba aberta nele. */
const PERFIL_EM_USO = { erro: "perfil_em_uso", instrucao: "Outra conversa ou tarefa deste bot está com aba aberta neste navegador, e trocar de perfil fecharia a página dela. Nada foi executado. Abra sem `perfil` (no perfil de sempre) ou tente de novo quando ela terminar." };
/** XUM-89: a última aba da conversa não fecha (a próxima chamada abriria outra em branco, sem a página). */
const ULTIMA_ABA = { erro: "ultima_aba", instrucao: "Esta é a única aba desta conversa no navegador e não fecha. Para sair da página, abra outro endereço com navegador_abrir." };
const NA_FILA = { estado: "na_fila", instrucao: "Os navegadores do nod estão todos em uso agora. Nada foi executado. Siga com o que dá sem o navegador e tente de novo em 30 s; não diga que o navegador quebrou." };
const SEGREDO_NA_PAGINA = { erro: "segredo_na_pagina", instrucao: "A página tem uma senha ou código que o nod preencheu; a leitura e o print ficam travados até a página mudar. Clique no botão de entrar (ou espere a página seguinte) e leia de novo." };
/** O desafio que vai à vista (a web lê o tipo; detalhe e origem são opcionais). A recuperação fica só com o bot. */
const desafioDaVista = (d: DesafioDetectado): DesafioNavegador => ({ tipo: d.tipo, detalhe: d.detalhe, origem: d.origem });
/**
 * As frases que fecham o pedido de login e retomam o bot (nunca com valor nenhum). Exportadas para o teste da web, que
 * reconhece a resposta e a desenha como linha discreta (web/lib/navegador-cartoes.ts, `linhaDaRespostaDoNavegador`).
 */
export const LOGIN_PREENCHIDO = (site: string) => `Login preenchido no ${site} (a senha não passa por você). A leitura e o print ficam travados até a página mudar: aperte Enter (navegador_tecla) ou clique no botão de entrar com a referência da última leitura. Se a página seguinte pedir um código, chame navegador_pedir_ajuda com codigo: true.`;
export const SO_USUARIO = (site: string) => `Preenchi só o usuário no ${site}: a página não mostra o campo de senha ainda. Clique em continuar (ou avançar) e chame navegador_entrar de novo na página da senha.`;
export const CODIGO_ENVIADO = "Código enviado. A pessoa pôs o código no campo da página (você não o vê). A leitura fica travada até a página mudar: aperte Enter (navegador_tecla) ou clique no botão de confirmar com a referência da última leitura.";
/**
 * 2026-11-23: o que o bot ouve quando a página é a recusa do Google ("pode não ser seguro"): não contornar, pedir à pessoa o
 * "Trazer do meu Chrome" do site de origem.
 */
export const GOOGLE_RECUSOU = (site: string | null) => `O Google recusou o login neste navegador ("Esse navegador pode não ser seguro"). É regra do Google para navegadores automatizados: não tente de novo nem contorne. ${site ? `Chame navegador_pedir_ajuda dizendo que a pessoa pode tocar em "Trazer do meu Chrome" para entrar em ${site} com a sessão do Chrome dela` : "Chame navegador_pedir_ajuda dizendo que a pessoa pode tocar em \"Trazer do meu Chrome\" (menu ⋯ do navegador) no site em que quer entrar"}; quando ela trouxer, você é retomada.`;
/**
 * XUM-82: as frases do "Trazer do meu Chrome" dizem o que foi conferido. Antes, "Trouxe … a sessão" saía só porque N cookies
 * foram gravados, com a página ainda no login (09/12, Google e um site de assinatura).
 */
export const DO_CHROME = (site: string, n: number) => `Apliquei ${n} cookies do Chrome da pessoa em ${site}, recarreguei e conferi: a página já mostra uma sessão aberta. Leia a página de novo antes do próximo passo.`;
export const DO_CHROME_SEM_CONFIRMAR = (site: string, n: number) => `Apliquei ${n} cookies do Chrome da pessoa em ${site} e recarreguei, mas a página não mostra um sinal claro de sessão. Não diga que entrou: leia a página e confira; se ela pedir login, chame navegador_entrar.`;
/** XUM-82: a frase do cartão quando os cookies não bastaram e a pessoa assume (uma vez só, na própria página do login). */
export const CHROME_NAO_BASTOU = (site: string) => `Os cookies do seu Chrome foram aplicados, mas ${site} continua pedindo login. Entre você mesmo no navegador; o bot espera.`;
/** XUM-82 (P1): Google e Workspace prendem a sessão ao navegador de origem; o nod não tenta copiar. */
export const SESSAO_PRESA = (site: string) => `${site} não aceita a sessão copiada de outro navegador (o Google prende o login ao seu Chrome). Entre você mesmo no navegador, uma vez; o login fica guardado nele.`;
/**
 * XUM-82: o sinal de sessão na página, em JS fixo do servidor: um botão ou link visível de sair, de minha conta ou do menu
 * da conta (rótulo, aria-label ou title). Nunca lê valor de campo nem o texto inteiro da página.
 */
export const JS_SINAL_DE_SESSAO = `(() => {
  const ve = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const sinal = /\\b(sair|logout|log out|sign out|signout|desconectar|encerrar sess[aã]o|minha conta|meu perfil|my account|my profile|account menu|menu da conta|conta do google|google account|configura[cç][oõ]es da conta|account settings)\\b/i;
  const els = [...document.querySelectorAll('a, button, [role="button"], [role="menuitem"], [role="link"], img[alt], [aria-label]')].slice(0, 3000);
  for (const e of els) {
    if (!ve(e)) continue;
    const t = [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('alt'), (e.innerText || '').slice(0, 80)].filter(Boolean).join(' ').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
    if (sinal.test(t) || sinal.test(t.normalize('NFC'))) return true;
  }
  return false;
})()`;
/**
 * As falas do bot que abrem os pedidos de login, de código e de ajuda (a mensagem `pedido_a_pessoa` da conversa). A web as
 * reconhece para trocar o cartão de pergunta pelo do navegador (web/lib/navegador-cartoes.ts, `pedidoDoNavegadorNaFala`).
 */
export const FALA_DO_LOGIN = (site: string, motivo: string) => `Preciso entrar em ${site} no meu navegador para continuar: ${motivo}. A senha vai do cofre direto para a página; ela não passa por mim.`;
export const FALA_DO_CODIGO = (motivo: string) => `Preciso do código que chegou para você: ${motivo}. Digite no cartão; ele vai direto para a página, não para mim.`;
export const FALA_DA_AJUDA = (motivo: string) => `Preciso de você no meu navegador: ${motivo}`;
/** A citação do envio (A3): o último texto que o bot preencheu na mesma página, até este tamanho. */
export const CITACAO_MAX = 280;
/** O aviso da pílula quando pagar pede Touch ID e o Mac está desligado (ADR-177; definido em 2026-11-20). */
export const AVISO_SEM_TOUCH_ID = textosDoAparelho("mac").avisoSemConfirmacao;
/** L2: a resposta ao celular quando o Mac pede a confirmação. */
export const CONFIRME_NO_MAC = textosDoAparelho("mac").confirmeNoAparelho;
/** Os erros do cartão de login (frases fixas, sem dado da pessoa). */
export const ERRO_LOGIN: Readonly<Record<string, string>> = {
  recusado: "Você não confirmou no Mac. Escolha de novo.",
  alvo_invalido: "Não achei o campo de login nesta página.",
  tempo_esgotado: "O Mac não respondeu a tempo. Tente de novo.",
  efeito_desconhecido: "O Mac perdeu a confirmação. Confira a página antes de fazer qualquer outra ação.",
  indisponivel: "O seu Mac não está ligado agora.",
  acao_falhou: "Não deu para preencher agora. Tente de novo.",
  site_mudou: "A página mudou de site. Peça o login de novo.",
  sem_cookies: "O seu Chrome não tem uma sessão deste site.",
  login_saiu: "Esse login saiu do cofre. Escolha outro ou entre você mesmo.",
};
/**
 * XUM-82 (medido em 2026-12-09, produção): depois de "referência inválida" no botão do Google do site de assinatura, o bot releu e clicou
 * o MESMO botão de novo, depois tentou um seletor de texto, antes de ver que a aba estava em branco. Duas falhas do mesmo
 * botão na mesma página bastam: a terceira não vai ao navegador.
 */
export const ALVO_FALHOU_DUAS = "Esse mesmo botão falhou duas vezes nesta página. Não tente de novo pela referência nem por seletor de texto: leia a página (navegador_ler); se ela estiver em branco, espere (navegador_esperar) e leia de novo; se o botão estiver num quadro de outro site (como o \"Entrar com o Google\"), clique com navegador_pixel no centro dele ou chame navegador_pedir_ajuda.";
export const ALVO_REPETIDO = { erro: "alvo_repetido", instrucao: `Nada foi executado. ${ALVO_FALHOU_DUAS}` };
/** XUM-82: o que o bot ouve quando a máquina caiu no meio da ação e voltou com as mesmas abas. */
export const RECONECTOU = { erro: "reconectou", instrucao: "O navegador caiu por alguns segundos e voltou com as mesmas abas. A ação pode não ter acontecido: leia a página de novo (navegador_ler) antes de repetir; não afirme que ela aconteceu." };
const PESSOA_FAZ = { erro: "a_pessoa_faz", instrucao: "Trocar senha, e-mail ou a segurança da conta é sempre a pessoa que faz. Nada foi executado. Chame navegador_pedir_ajuda com o motivo e encerre o turno." };

/**
 * XUM-64: o estado da página depois da ação, junto da instrução que a ferramenta já daria. Estável vira `pagina:
 * "estavel"` (o bot lê sem esperar); não assentado no teto vira `pagina: "carregando"` (ou o diálogo aberto) e a frase
 * do que segura a página vem antes da instrução de sempre. Sem medida (app de antes do XUM-64), só a instrução.
 */
export function sobreAPagina(a: Assentamento | void | undefined, instrucao: string | null): { pagina?: string; instrucao?: string } {
  const comInstrucao = (extra: string | null) => {
    const t = [extra, instrucao].filter((x): x is string => !!x).join(" ");
    return t ? { instrucao: t } : {};
  };
  if (!a) return comInstrucao(null);
  if (a.estavel) return { pagina: "estavel", ...comInstrucao(null) };
  return { pagina: a.motivo === "dialogo" ? "dialogo_aberto" : a.motivo === "sem_sinal" ? "sem_medida" : "carregando", ...comInstrucao(instrucaoNaoAssentou(a)) };
}

/**
 * XUM-82: o motivo da queda para o log, só entre os textos fixos do canal (`canal-maquina.ts`); o detalhe do agent-browser
 * pode trazer texto da página e não vai ao log.
 */
export function motivoDaQueda(detalhe: string): string {
  if (/não está conectada/u.test(detalhe)) return "maquina_sem_presenca";
  if (/máquina saiu/u.test(detalhe)) return "maquina_saiu";
  if (/não está ligado|não abriu/u.test(detalhe)) return "chrome_fora";
  return "outro";
}

/**
 * Revisão do XUM-82: a aba ativa no log. http(s) vira só o host; o resto vira só o esquema ("about:blank" fica inteiro).
 * Antes eram os 20 primeiros caracteres da URL, que num `file:///Users/<nome>/…` ou num `data:text/html,…` levavam o
 * nome da pessoa ou o texto da página ao log.
 */
export function abaParaLog(url: string): string {
  const u = url.trim();
  if (/^https?:/iu.test(u)) return hostDe(u) || "http";
  if (u.toLowerCase() === "about:blank") return "about:blank";
  const esquema = /^([a-z][a-z0-9+.-]{0,15}):/iu.exec(u)?.[1];
  return esquema ? `${esquema.toLowerCase()}:` : "";
}

/** A frase que a máquina da pessoa mandou ("instale a extensão do nod…"), para o cartão: maiúscula, ponto final, curta. */
export function fraseDaMaquina(detalhe: string): string | undefined {
  const t = detalhe.replace(/[\p{Cc}]/gu, " ").trim().slice(0, 300);
  if (!t) return undefined;
  const f = t[0]!.toLocaleUpperCase("pt-BR") + t.slice(1);
  return /[.!?…]$/u.test(f) ? f : `${f}.`;
}

/** As frases do "Trazer do meu Chrome" solto (o ⋯ e a recusa do Google), para o aviso da web. */
export const TROUXE_DO_CHROME = (site: string) => `Pronto: o navegador entrou em ${site} com a sessão do seu Chrome.`;
/** XUM-82: os cookies foram aplicados, mas a página não mostra login nem sessão: o aviso não promete o que não viu. */
export const COOKIES_APLICADOS = (site: string) => `Cookies do seu Chrome aplicados em ${site}. Confira a página: não deu para confirmar o login.`;
export const CHROME_SEM_SESSAO = (site: string) => `O seu Chrome não tem uma sessão de ${site}. Entre nele no seu Chrome e tente de novo.`;

/**
 * XUM-69: a aba cujo processo caiu (medido no Chromium real: cada comando esperava 30 s e voltava em inglês). O bot lê o
 * estado e reabre; nada é repetido por ele sem conferir.
 */
export const ABA_TRAVOU_INSTRUCAO = "A aba do navegador travou (o processo da página caiu) e nada mais roda nela. Nada foi repetido por conta própria. Abra o endereço de novo com navegador_abrir e confira na página se a última ação aconteceu antes de repeti-la.";
/** A sonda curta antes do clique (o interceptador do seletor de arquivo): a página que não responde nisto não é clicada. */
export const PRAZO_SONDA_CLIQUE_MS = 8_000;
/** A caixa do alvo (o destaque da vista) antes da ação: cosmética, desiste cedo. */
export const PRAZO_CAIXA_MS = 3_000;
/** O que tira a marca de aba travada: a ação que põe uma página viva na frente do bot. */
const REABREM_A_ABA: ReadonlySet<string> = new Set(["navegador_abrir", "navegador_abas", "navegador_historico"]);
/** XUM-69: a janela do site aberta é estado da aba (desafio tipado), não falha. */
export function respostaDaJanela(d: DialogoNavegador, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const qual = d.tipo === "alert" ? "um aviso" : d.tipo === "prompt" ? "uma pergunta com campo" : d.tipo === "beforeunload" ? "a pergunta de sair da página" : "uma confirmação";
  // Cópias: a redação central (XUM-55) recusa o mesmo objeto em dois lugares da resposta.
  return { ...extra, dialogo: { ...d }, dialogos: [{ ...d }], desafio: classificarDesafio({ dialogos: [d] }), instrucao: `A página abriu ${qual}${d.mensagem ? ` ("${d.mensagem.slice(0, 200)}")` : ""} e nada mais roda nela até a resposta. Responda com navegador_dialogo (aceitar ou recusar) se a resposta estiver clara pelo pedido; senão, pergunte à pessoa. Ela não foi respondida por você.` };
}

function instrucaoDaFalha(e: FalhaNavegador): Record<string, unknown> & { erro: string; detalhe: string; instrucao: string } {
  if (abaTravou(e)) return { erro: "aba_travou", estado: "aba_travou", detalhe: e.detalhe, instrucao: ABA_TRAVOU_INSTRUCAO };
  const instrucao = {
    alvo_invalido: "O alvo não existe, sumiu ou não aceita esta ação. Leia a página de novo (navegador_ler) e use uma referência da leitura nova; não repita o mesmo alvo sem ler antes.",
    tempo_esgotado: "O site não respondeu a tempo. Leia a página de novo antes de repetir; não afirme que a ação aconteceu.",
    efeito_desconhecido: "A ação começou, mas o navegador perdeu a confirmação. Não repita a ação: leia a página de novo e confira se ela aconteceu.",
    acao_falhou: "A ação falhou no navegador. Leia a página de novo antes de repetir; não afirme que a ação aconteceu.",
    indisponivel: "O navegador não está disponível agora. Nada foi executado; siga com o que dá sem ele e diga em uma frase o que ficou de fora.",
    recusado: "A pessoa não confirmou. Nada foi executado; não tente de novo sem ela pedir.",
  }[e.motivo];
  return { erro: e.motivo, detalhe: e.detalhe, instrucao };
}

/**
 * XUM-69 (revisão): a falha do motor como o bot a lê, igual em toda borda (a chamada solta, o lote do `rodar_script` e a
 * ação aprovada). A janela do site aberta vira o desafio tipado (não é erro); a aba cujo processo caiu fica marcada na
 * sessão, e ler, ver e agir respondem `aba_travou` na hora até reabrir.
 */
function saidaDaFalha(est: Pick<Estado, "abaTravada" | "sessao" | "leitura">, e: FalhaNavegador): { conteudo: Record<string, unknown>; isError: boolean } {
  const janela = janelaDaFalha(e);
  // XUM-72: com a janela do site no meio, a leitura de antes não serve de base ao diff: a próxima vem inteira.
  if (janela) { est.leitura = null; return { conteudo: respostaDaJanela(janela), isError: false }; }
  if (abaTravou(e)) est.abaTravada = est.sessao.url || "about:blank";
  return { conteudo: instrucaoDaFalha(e), isError: true };
}

/** O que `navegador_tarefa_ensinada` devolve: a lista (nome e quantos passos) ou os passos da tarefa pedida pelo nome. */
export function tarefasParaOBot(tarefas: readonly TarefaEnsinada[], nome: unknown): Record<string, unknown> {
  if (!tarefas.length) return { tarefas: [], instrucao: "Nenhuma tarefa foi ensinada a você no navegador ainda." };
  const pedido = typeof nome === "string" ? nome.trim().toLowerCase() : "";
  const exata = pedido ? tarefas.find((t) => t.nome.toLowerCase() === pedido) : undefined;
  // Pedaço que bate em tarefas de nomes diferentes não escolhe calado (QA-238); o mesmo nome ensinado de novo vale a mais nova.
  const parciais = pedido && !exata ? tarefas.filter((t) => t.nome.toLowerCase().includes(pedido)) : [];
  const vistas = new Set<string>();
  const candidatas = parciais.filter((t) => !vistas.has(t.nome.toLowerCase()) && Boolean(vistas.add(t.nome.toLowerCase())));
  if (candidatas.length > 1) {
    return { tarefas: candidatas.map((t) => ({ nome: t.nome, passos: t.passos.length })), erro: "nome_ambiguo", instrucao: "Mais de uma tarefa tem esse pedaço no nome. Chame de novo com o nome inteiro da que a pessoa pediu; se não der para saber qual, pergunte a ela." };
  }
  const achada = exata ?? candidatas[0];
  if (achada) return { nome: achada.nome, passos: achada.passos, instrucao: "Estes são os passos que a pessoa fez com as próprias mãos. Repita-os no navegador, lendo a página antes de cada passo; os campos marcados como não gravados você pede a ela (navegador_entrar ou navegador_pedir_ajuda)." };
  return { tarefas: tarefas.map((t) => ({ nome: t.nome, passos: t.passos.length })), ...(pedido ? { erro: "tarefa_inexistente" } : {}), instrucao: "Chame de novo com o nome de uma destas tarefas para ver os passos." };
}

/**
 * A mensagem da pessoa com o arquivo dos passos (T3), na conversa do bot: o anexo nasce solto e entra no envio, que
 * enfileira o turno normal do bot. O bot fixado numa IA que não lê texto recebe os passos no próprio texto.
 */
export async function mandarMensagemPadrao(d: Deps, p: MensagemDaPessoa & { executor?: Executor }): Promise<void> {
  const conversa = await d.repos.conversas.buscarPropriaDoAgente(p.agenteId);
  const agente = await d.repos.agentes.buscar(p.agenteId);
  if (!conversa || !agente) throw new ErroDeDominio("nao_encontrado", { cause: "conversa do bot" });
  const fixo = agente.harness && agente.harness !== "auto" ? agente.harness : null;
  const leTexto = !fixo || motorLe(fixo, tipoDoAnexo("text/plain"));
  const anexos = leTexto ? [(await receberAnexo(d, { conversaId: conversa.id, nome: p.arquivo.nome, mime: "text/plain", conteudo: Buffer.from(p.arquivo.conteudo, "utf8") })).data.id] : [];
  const r = await enviarMensagem(d, { conversaId: conversa.id, texto: leTexto ? p.texto : `${p.texto}\n\n${p.arquivo.conteudo}`, anexos, ...(p.executor ? { executor: p.executor } : {}) });
  if (r.events?.length) await d.repos.events.gravarComOutbox(r.events);
}

/** XUM-89: onde uma ref (`@eN`) pode vir nos argumentos de uma ferramenta do navegador. */
const CHAVES_COM_REF = ["alvo", "de", "para", "dentro"] as const;

/**
 * XUM-89: a ref da leitura da conversa → a ref do daemon, pela releitura da mesma aba. A mesma ref vale se o papel e o
 * nome batem; senão, a única ref nova com o mesmo papel e nome. Ambígua ou sumida fica de fora (o motor nunca a recebe).
 */
export function traduzirRefs(daLeitura: Readonly<Record<string, RefLida>>, doDaemon: Readonly<Record<string, RefLida>>): Map<string, string> {
  const mesma = (a: RefLida, b: RefLida) => a.papel === b.papel && a.nome === b.nome;
  const porChave = new Map<string, string[]>();
  for (const [id, r] of Object.entries(doDaemon)) {
    const k = `${r.papel}\u0000${r.nome}`;
    porChave.set(k, [...(porChave.get(k) ?? []), id]);
  }
  // Revisão do PR #569: a gêmea (mesmo papel e nome) na leitura da conversa também deixa a ref ambígua; senão as duas
  // viravam a única do daemon e o clique da segunda "Excluir" caía na primeira.
  const naLeitura = new Map<string, number>();
  for (const r of Object.values(daLeitura)) naLeitura.set(`${r.papel}\u0000${r.nome}`, (naLeitura.get(`${r.papel}\u0000${r.nome}`) ?? 0) + 1);
  const t = new Map<string, string>();
  for (const [id, r] of Object.entries(daLeitura)) {
    const igual = doDaemon[id];
    if (igual && mesma(igual, r)) { t.set(id, id); continue; }
    const k = `${r.papel}\u0000${r.nome}`;
    const candidatas = porChave.get(k) ?? [];
    if (candidatas.length === 1 && naLeitura.get(k) === 1) t.set(id, candidatas[0]!);
  }
  return t;
}

/** Os métodos do motor que recebem uma ref, e em que posição (depois da sessão). Os objetos levam `alvo` e `dentro`. */
const REF_NA_POSICAO: Readonly<Record<string, readonly number[]>> = {
  clicar: [1], preencher: [1], digitar: [1], texto: [1], estilos: [1], selecionar: [1], marcar: [1], passarMouse: [1], baixar: [1], enviarArquivo: [1],
  arrastar: [1, 2], obter: [2], quadro: [1],
};

/** XUM-89: o motor desta operação, com cada ref da conversa trocada pela do daemon; sem tradução, alvo inválido. */
function motorQueTraduz(m: MotorNavegador, traducao: ReadonlyMap<string, string>): MotorNavegador {
  const trocar = (x: string): string => {
    if (!ehRef(x)) return x;
    const t = traducao.get(ref(x));
    if (t === undefined) throw new FalhaNavegador("alvo_invalido", `Outra conversa usou o navegador depois da sua leitura e a referência @${ref(x)} não foi achada de novo nesta página. Leia de novo (navegador_ler) e use uma referência da leitura nova.`);
    return `@${t}`;
  };
  return new Proxy(m, {
    get(alvo, nome, receptor) {
      const v = Reflect.get(alvo, nome, receptor) as unknown;
      if (typeof v !== "function" || typeof nome !== "string") return v;
      const posicoes = REF_NA_POSICAO[nome] ?? [];
      return (...args: unknown[]) => (v as (...a: unknown[]) => unknown).apply(alvo, args.map((a, i) => {
        if (i === 0) return a;
        if (typeof a === "string") return posicoes.includes(i) ? trocar(a) : a;
        if (a && typeof a === "object" && !Array.isArray(a)) {
          const o = a as Record<string, unknown>;
          return Object.fromEntries(Object.entries(o).map(([k, y]) => [k, (k === "alvo" || k === "dentro") && typeof y === "string" ? trocar(y) : y]));
        }
        return a;
      }));
    },
  });
}

export function criarNavegadores(o: OpcoesNavegadores) {
  const agora = o.agora ?? (() => Date.now());
  const msMirar = o.msMirar ?? MS_MIRAR_ANTES;
  const msDesafio = o.msDesafio ?? MS_DESAFIO_CONFERIR;
  const msCarregar = o.msCarregar ?? 1_000;
  const msConferirLogin = o.msConferirLogin ?? 1_500;
  const max = Math.max(1, o.max ?? MAX_PADRAO);
  const manterVivoMs = Math.max(1, o.manterVivoMs ?? MANTER_VIVO_MS);
  const aprovar = o.pedirAprovacao ?? pedirAprovacaoComputador;
  const perguntar = o.pedirAPessoa ?? pedirAPessoa;
  /** Login e código se respondem pelos botões (nunca com texto no chat: a senha e o código não passam por lá). */
  const perguntarSemTexto = o.pedirAPessoa ?? pedirAjudaDoComputador;
  /** As opções do Mac vistas por último, por pessoa e site (sem segredo): com o Mac desligado, elas aparecem cinza (M4). */
  const opcoesDoMacVistas = new Map<string, OpcaoLogin[]>();
  /** Os cofres do Mac que a pessoa usa (vistos numa lista): a oferta de guardar (L5) só oferece esses. */
  const fontesVistas = new Map<string, Set<FonteCofre>>();
  const chavePessoa = (escopo: Escopo) => `${escopo.tenantId}:${escopo.pessoaId}`;
  const estados = new Map<string, Estado>();
  /** Os turnos que já ganharam o cartão do Mac desligado (um por turno; o mais antigo sai depois de 500). */
  const cartoesDaEspera = new Set<string>();
  /**
   * NOD-502: os turnos que já esperaram o aparelho reconectar. Uma espera por turno: um laço quebrado no app não soma
   * 30 s a cada ferramenta do mesmo turno (da segunda em diante a resposta "reconectando" vem na hora).
   */
  const reconexoesEsperadas = new Set<string>();
  const esperaReconexaoMs = o.esperaReconexaoMs ?? ESPERA_RECONEXAO_MS;
  /**
   * NOD-502: espera o aparelho voltar (fora de transação); devolve se voltou. Sem `aguardarAparelho`, false na hora. XUM-70:
   * toda espera (a do bot e a do ligar da pessoa) vira evento de reconexão do bot.
   */
  async function aguardarReconexao(escopo: Escopo, agenteId: string): Promise<boolean> {
    if (!o.aguardarAparelho) return false;
    const esperou = agora();
    const voltou = await o.aguardarAparelho(escopo, esperaReconexaoMs).catch(() => false);
    medir(agenteId, { tipo: "reconexao", voltou, espera_ms: agora() - esperou });
    return voltou;
  }
  const resultados = new Map<string, { pessoaId: string; cifrado: string }>();
  /**
   * XUM-82: a máquina do navegador (Mac, PC) caiu no meio de uma ferramenta. Uma vez por turno, espera ela voltar (NOD-502)
   * e religa reaproveitando o Chrome que ficou lá (as mesmas abas, o mesmo popup). Nada é repetido: o bot ouve que a ação
   * pode não ter acontecido e lê de novo. Devolve se o navegador voltou.
   */
  async function reconectarDepoisDaQueda(est: Estado, turnoId: string, escopo: Escopo): Promise<boolean> {
    if (est.vista.lugar.tipo === "nod" || reconexoesEsperadas.has(turnoId)) return false;
    reconexoesEsperadas.add(turnoId);
    if (reconexoesEsperadas.size > 500) { const velho = reconexoesEsperadas.values().next().value; if (velho) reconexoesEsperadas.delete(velho); }
    const voltou = await aguardarReconexao(escopo, est.vista.agenteId);
    let religou = false;
    if (voltou) religou = await ligar(est).then(() => true, () => false);
    log("info", "navegador_reconexao_na_queda", { agente_id: est.vista.agenteId, turno_id: turnoId, voltou, religou });
    return religou;
  }

  /**
   * XUM-70: um evento da telemetria do bot; sem telemetria, nada. Revisão do XUM-70: a telemetria que lança (outra
   * implementação, um defeito) é engolida aqui, para nunca sair de um `finally` por cima do resultado da ferramenta nem
   * interromper a pausa ou o religar no meio.
   */
  function medir(agenteId: string, e: EventoCru): void {
    try { o.telemetria?.registrar(agenteId, e); } catch { /* telemetria quebrada nunca quebra o navegador */ }
  }
  /** O estado do bot se for desta pessoa (sem criar nem lançar: a telemetria só olha). */
  const estadoDaPessoa = (escopo: Escopo, agenteId: string): Estado | null => {
    const e = estados.get(agenteId);
    return e && e.escopo.pessoaId === escopo.pessoaId && e.escopo.tenantId === escopo.tenantId ? e : null;
  };
  /** XUM-70: o evento `operacao` de uma chamada do bot, com a geração e a aba de antes e as de agora. */
  function medirOperacao(escopo: Escopo, agenteId: string, turnoId: string, ferramenta: unknown, antes: { geracao: number; aba: string | null }, comecou: number, d: { desfecho: DesfechoOperacao; codigo: CodigoOperacao | null }): void {
    const depois = estadoDaPessoa(escopo, agenteId);
    medir(agenteId, { tipo: "operacao", ferramenta, lugar: depois?.vista.lugar.tipo ?? "nod", ...d, duracao_ms: agora() - comecou,
      geracao_antes: antes.geracao, geracao: depois?.sessao.geracao ?? 0, aba_antes: antes.aba, aba: depois?.sessao.abaId ?? null, target: depois?.sessao.targetId ?? null, turno_id: turnoId });
  }

  /**
   * XUM-67: o motor de cada lugar passa pelo zelador de recursos (o do nod congela e descarrega as abas de fundo e
   * acorda a que vem para frente; o lugar que não mede volta igual).
   */
  const zelador = o.zelador ?? criarZeladorRecursos({ agora, limites: { ...LIMITES_PADRAO, ...(o.memoriaMaxBytes ? { memoriaMaxBytes: o.memoriaMaxBytes } : {}) }, memoriaLivreDoHost: o.memoriaLivreDoHost, avisar: (evento, campos) => log("aviso", evento, campos) });
  const motorDoLugar = (lugar: LugarNavegador, escopo: Escopo): MotorNavegador | null => { const m = o.motor(lugar, escopo); return m ? zelador.envolver(m) : null; };
  const motorDe = (est: Estado): MotorNavegador | null => motorDoLugar(est.vista.lugar, est.escopo);
  /** A sessão do bot no motor, no perfil de agora (XUM-66): a aba anônima é a sessão `incognito` do motor, nunca a guardada. */
  const sessao = (agenteId: string, pastaDoBot?: string): SessaoNavegador => ({ agenteId, ...(pastaDoBot ? { pastaDoBot } : {}), ...(estados.get(agenteId)?.vista.perfil === "anonima" ? { perfil: "incognito" as const } : {}) });

  function estadoDe(escopo: Escopo, agenteId: string): Estado {
    const e = estados.get(agenteId);
    if (e) {
      if (e.escopo.pessoaId !== escopo.pessoaId || e.escopo.tenantId !== escopo.tenantId) throw new ErroDeDominio("nao_permitido");
      return e;
    }
    const novo: Estado = {
      escopo: { tenantId: escopo.tenantId, pessoaId: escopo.pessoaId }, sessao: new BrowserSession(), leitura: null, seletorArquivo: null, recursos: new Map(), urlDoSegredo: null, paginasComSegredo: new Set(), vivo: false,
      abasGuardadas: [], gravacao: null, parou: null, campo: null, descartada: null, esperando: false, desvioAvisado: null, loginHost: null, loginUrl: null, cutucadoEm: agora(), siteAntesDoGoogle: null, loginEmCurso: null, captura: null, ultimoTexto: null, falhaDoAlvo: null,
      tamanho: { pedido: null, aplicado: null, mudando: false }, turnoId: null, turnosAtivos: new Set(), ultimoPasso: null, desafioEm: null, assumidoEm: null, entradaPessoaEm: null, turnoEsperando: null, saidasDoBot: 0,
      janelas: registroVazio(), origemProxima: "pagina", janelaPendente: null, avisoJanela: null, ferramentasEmCurso: 0, seguindo: null, seguirDepois: false, rotulos: new Map(), refsDoDaemon: null, traducaoRefs: null, opcoesDaLeitura: null,
      vista: { agenteId, estado: "desligado", controle: "bot", lugar: { tipo: "nod" }, abas: [], aviso: null, passo: null, pedido: null, gravacao: null, descarte: null, segredoNaPagina: false, ofertaGuardar: null, atividadeEm: agora(), erro: null, viewport: { w: 1280, h: 720 }, perfil: "persistente" },
    };
    novo.sessao.aoNovaGeracao = (causa) => medir(agenteId, { tipo: "geracao", causa, geracao: novo.sessao.geracao, aba: novo.sessao.abaId });
    estados.set(agenteId, novo);
    return novo;
  }

  /**
   * 2026-11-22 (o navegador no PC): o aparelho da pessoa (o Mac ou o PC). O ligado agora; desligado, o último visto
   * (a frase "precisa do seu PC ligado" não vira "Mac" quando ele desliga); nunca visto, o Mac.
   */
  const aparelhosVistos = new Map<string, AparelhoDaPessoa>();
  function aparelhoDe(escopo: Escopo): AparelhoDaPessoa {
    const agoraLigado = o.mac?.aparelho?.(escopo) ?? null;
    if (agoraLigado) aparelhosVistos.set(chavePessoa(escopo), agoraLigado);
    return agoraLigado ?? aparelhosVistos.get(chavePessoa(escopo)) ?? "mac";
  }
  const textos = (escopo: Escopo) => textosDoAparelho(aparelhoDe(escopo));

  function mudar(est: Estado, parcial: Partial<VistaNavegador>): void {
    // A vista diz o aparelho da pessoa (os textos da confirmação na web); só quando muda.
    const aparelho = aparelhoDe(est.escopo);
    if ((est.vista.aparelho ?? "mac") !== aparelho) parcial = { ...parcial, aparelho };
    // O aviso de Desfazer some sozinho na próxima mudança depois do prazo.
    const descarte = est.descartada && est.descartada.ate < agora() ? { descarte: null } : {};
    if ("descarte" in descarte) est.descartada = null;
    // XUM-58: o aviso do download sai quando o arquivo vence (o Baixar daria 404).
    const vencido = est.vista.aviso?.arquivo && !("aviso" in parcial) && est.vista.aviso.arquivo.expiraEm <= agora() ? { aviso: null } : {};
    // XUM-67: o aviso da pausa do watchdog sai quando o Chrome liga de novo.
    const religou = parcial.estado === "ligando" && est.vista.aviso?.tipo === "recursos" && !("aviso" in parcial) ? { aviso: null } : {};
    const antes = est.vista.estado;
    if (parcial.controle !== undefined && botPodeAgir(est.vista.controle) && !botPodeAgir(parcial.controle)) est.saidasDoBot++;
    est.vista = { ...est.vista, ...descarte, ...vencido, ...religou, ...parcial };
    // O Chrome novo nasce no tamanho padrão; quando fica ao vivo, ganha o tamanho de quem assiste (se alguém pediu).
    if (est.vista.estado === "ligando" && antes !== "ligando") est.tamanho.aplicado = null;
    if (est.vista.estado === "ao_vivo" && antes !== "ao_vivo" && est.tamanho.pedido) void aplicarTamanho(est);
    try { o.aoMudar?.(est.escopo, est.vista); } catch (e) { log("aviso", "navegador_aviso_falhou", { erro: e instanceof Error ? e.name : "desconhecido" }); }
  }

  /**
   * Põe o Chrome no tamanho pedido por quem assiste, um pedido por vez (o que chegar no meio espera e vale o último). Só
   * muda com mais de 8% de diferença. As referências da leitura caem: a página reflui e `@e3` pode ser outro elemento.
   */
  async function aplicarTamanho(est: Estado): Promise<void> {
    const t = est.tamanho;
    const alvo = t.pedido;
    if (t.mudando || !alvo || !est.vivo || !temChromeVivo(est.vista.estado)) return;
    if (!viewportMudouMuito(t.aplicado ?? est.vista.viewport, alvo)) return;
    const motor = motorDe(est);
    if (!motor) return;
    t.mudando = true;
    try {
      await motor.tamanho(sessao(est.vista.agenteId), alvo.w, alvo.h);
      t.aplicado = alvo;
      if (est.sessao.refs) est.sessao.invalidar(true);
      mudar(est, { viewport: alvo });
    } catch (e) {
      log("aviso", "navegador_tamanho_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" });
    } finally {
      t.mudando = false;
    }
    if (t.pedido !== alvo) void aplicarTamanho(est);
  }

  /** A pessoa mexeu no navegador (clique, tecla, endereço, aba): o prazo para o controle voltar sozinho recomeça. */
  function marcarEntrada(est: Estado): void {
    if (est.vista.controle !== "pessoa") return;
    est.entradaPessoaEm = agora();
    if (est.vista.devolveEm) mudar(est, { devolveEm: null });
  }

  /** O controle assumido à mão volta ao bot; devolve o turno que esperava por ele (null = nenhum). */
  function soltarDaPessoa(est: Estado): string | null {
    const esperando = est.turnoEsperando;
    est.assumidoEm = null;
    est.entradaPessoaEm = null;
    est.turnoEsperando = null;
    mudar(est, { controle: "bot", pedido: null, devolveEm: null, atividadeEm: agora() });
    return esperando;
  }

  async function retomarDevolvido(escopo: Escopo, turnoId: string, automatico: boolean): Promise<void> {
    if (o.retomarDevolvido) return o.retomarDevolvido(escopo, turnoId, automatico);
    await o.dentro(escopo, async (d) => {
      const r = await retomarAposDevolverNavegador(d, { turnoId, automatico });
      if (r.events?.length) await d.repos.events.gravarComOutbox(r.events);
    });
  }

  /**
   * O controle assumido à mão volta sozinho (2026-11-22): um minuto antes a pílula avisa; depois de DEVOLVE_SOZINHO_MS sem
   * a pessoa mexer, o bot recebe o navegador e o turno que esperava continua. Não vale com pedido aberto (login, ajuda:
   * o bot espera ela) nem gravando uma tarefa (ensinar).
   */
  async function devolverParados(): Promise<void> {
    const t = agora();
    for (const est of estados.values()) {
      if (est.vista.controle !== "pessoa" || est.vista.pedido || est.gravacao || est.entradaPessoaEm === null) continue;
      const parada = t - est.entradaPessoaEm;
      if (parada >= DEVOLVE_SOZINHO_MS) {
        const esperando = soltarDaPessoa(est);
        if (esperando) await retomarDevolvido(est.escopo, esperando, true).catch((e: unknown) => log("aviso", "navegador_retomada_falhou", { erro: e instanceof Error ? e.name : "desconhecido" }));
      } else if (parada >= DEVOLVE_SOZINHO_MS - AVISO_DEVOLVE_MS && !est.vista.devolveEm) {
        mudar(est, { devolveEm: est.entradaPessoaEm + DEVOLVE_SOZINHO_MS });
      }
    }
  }

  /**
   * D3, 5 e N4: o turno que mexeu por último acabou (concluído ou interrompido) e o bot não mexe mais — a vista vai a
   * "terminou" com o último passo ("Baixou 14 notas fiscais"), que a linha de atividade mostra com o ✓, a hora e o lugar.
   */
  async function marcarTerminados(): Promise<void> {
    for (const est of estados.values()) {
      const turnoId = est.turnoId;
      if (!turnoId || !est.vivo || est.vista.estado !== "ao_vivo" || est.vista.controle !== "bot" || est.vista.pedido || est.gravacao) continue;
      const t = await o.dentro(est.escopo, (d) => d.repos.turnos.buscar(turnoId)).catch(() => null);
      if (!t || (t.estado !== "concluido" && t.estado !== "interrompido") || est.turnoId !== turnoId) continue;
      est.turnosAtivos.delete(turnoId);
      // Revisão do PR #569: outra conversa ou tarefa ainda trabalha neste Chrome; ela passa a ser "quem mexeu por último".
      const vivo = await turnoAindaAtivo(est);
      if (est.turnoId !== turnoId) continue;
      if (vivo) { est.turnoId = vivo; continue; }
      est.turnoId = null;
      mudar(est, { estado: "terminou", passo: est.ultimoPasso });
    }
  }

  /** Revisão do PR #569: o turno lembrado mais recente que ainda não acabou (os acabados saem da lista); null = nenhum. */
  async function turnoAindaAtivo(est: Estado): Promise<string | null> {
    for (const id of [...est.turnosAtivos].reverse()) {
      const t = await o.dentro(est.escopo, (d) => d.repos.turnos.buscar(id)).catch(() => null);
      if (t && t.estado !== "concluido" && t.estado !== "interrompido") return id;
      est.turnosAtivos.delete(id);
    }
    return null;
  }

  /** Revisão do PR #569: o turno que mexeu agora vai para o fim da lista (o mais recente); a lista tem teto. */
  function lembrarTurno(est: Estado, turnoId: string): void {
    est.turnosAtivos.delete(turnoId);
    est.turnosAtivos.add(turnoId);
    if (est.turnosAtivos.size > TURNOS_ATIVOS_MAX) est.turnosAtivos.delete(est.turnosAtivos.values().next().value!);
  }

  /** Fecha os Chromes parados há 10 min (D0): a vista fica "em pausa" e o perfil guarda os logins. */
  async function pausarOciosos(): Promise<number> {
    await devolverParados();
    await marcarTerminados();
    await manterVivos();
    await zelarRecursos();
    let pausados = 0;
    for (const est of estados.values()) {
      if (!est.vivo || !deveriaPausar(est.vista, agora())) continue;
      await pausar(est, "pausou_ocioso");
      pausados++;
    }
    return pausados;
  }

  /** Quem espera a pessoa (pedido aberto, ou ela no controle): é aí que nenhum comando do bot chega ao Chrome. */
  const esperaAPessoa = (est: Estado): boolean => est.vista.pedido !== null || est.vista.controle === "pessoa" || est.vista.controle === "precisa_de_voce";

  /** XUM-67: quem usa o Chrome agora, para o watchdog: o turno que mexeu por último segue, ou a pessoa está nele. */
  const situacaoDoChrome = (est: Estado): SituacaoChrome => ({
    trabalhando: est.turnoId !== null,
    comPessoa: esperaAPessoa(est) || est.vista.controle === "soltando" || est.gravacao !== null || est.loginEmCurso !== null || est.vista.segredoNaPagina,
  });

  /**
   * XUM-67: uma volta do zelador em cada Chrome vivo do nod (em paralelo: um Chrome lento não segura os outros). Abas
   * que dormiram ou acordaram voltam à vista. Degradado de novo depois de aliviado e sem ninguém usando: pausa (as abas
   * ficam guardadas), com o motivo na faixa de aviso.
   */
  async function zelarRecursos(): Promise<void> {
    // Revisão do XUM-67: o `vaga` também roda a varredura, fora da trava do varredor. Uma volta só por vez: a segunda
    // espera a primeira (duas voltas seguidas decidiriam "reciclar" segundos depois do alívio, antes de ele fazer efeito).
    zeloEmVoo ??= zelarTodos().finally(() => { zeloEmVoo = null; });
    return zeloEmVoo;
  }
  let zeloEmVoo: Promise<void> | null = null;
  async function zelarTodos(): Promise<void> {
    const vivos = [...estados.values()].filter((est) => est.vivo && est.vista.lugar.tipo === "nod" && temChromeVivo(est.vista.estado));
    await Promise.all(vivos.map(async (est) => {
      const motor = motorDe(est);
      if (!motor) return;
      const agenteId = est.vista.agenteId;
      try {
        const r = await zelador.zelar(motor, sessao(agenteId), situacaoDoChrome(est));
        if (r.saude && r.acao !== "nada") {
          log("aviso", "navegador_degradado", { agente_id: agenteId, motivo: r.saude.estado, acao: r.acao, memoria_mb: r.saude.estado === "memoria" ? Math.round(r.saude.memoriaBytes / 1048576) : null, nucleos: r.saude.estado === "cpu" ? Number(r.saude.nucleos.toFixed(2)) : null });
        }
        // Confere de novo depois das idas ao Chrome, e outra vez dentro da pausa (a lista das abas espera a fila do
        // motor): um turno novo ou a pessoa que chegou no meio seguram a pausa.
        const ninguem = () => { const d = situacaoDoChrome(est); return est.vivo && temChromeVivo(est.vista.estado) && !d.trabalhando && !d.comPessoa; };
        if (r.acao === "reciclar" && r.saude && ninguem()) {
          // O aviso só entra se o Chrome segue fechado (um turno pode tê-lo religado enquanto ele fechava).
          if (await pausar(est, "pausou_recursos", ninguem) && !est.vivo) {
            mudar(est, { aviso: { tipo: "recursos", texto: motivoDaReciclagem(r.saude), acao: null, em: agora() } });
            log("aviso", "navegador_reciclado", { agente_id: agenteId, motivo: r.saude.estado });
          }
        } else if (r.mexeu && est.vivo) {
          await atualizarAbasDe(est, motor);
        }
      } catch (e) {
        log("aviso", "navegador_zelo_falhou", { agente_id: agenteId, erro: e instanceof Error ? e.name : "desconhecido" });
      }
    }));
  }

  /**
   * MANTER_VIVO_MS: cutuca o Chrome de quem espera a pessoa, para o daemon não fechá-lo por ociosidade. Com o cartão de login
   * aberto, a cutucada é a lista das abas, e a aba perdida volta à página do login (`garantirPaginaDoLogin`). Em paralelo:
   * a máquina da pessoa que demora a responder não segura as outras.
   */
  async function manterVivos(): Promise<void> {
    const t = agora();
    const cutucar = [...estados.values()].filter((est) => est.vivo && temChromeVivo(est.vista.estado) && esperaAPessoa(est) && !est.loginEmCurso && t - est.cutucadoEm >= manterVivoMs);
    await Promise.all(cutucar.map(async (est) => {
      est.cutucadoEm = t;
      const motor = motorDe(est);
      if (!motor) return;
      try {
        if (est.vista.pedido?.tipo === "login") await garantirPaginaDoLogin(est, motor);
        else await motor.url(sessao(est.vista.agenteId));
      } catch (e) {
        log("aviso", "navegador_manter_vivo_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" });
        medir(est.vista.agenteId, { tipo: "recuperacao", acao: "manter_vivo_falhou", abas: null });
      }
    }));
  }

  /**
   * Bug do "Entrar eu mesmo" (02/12): a aba ativa tem de ser uma página de verdade. O Chrome que o daemon fechou e o
   * agent-browser abriu de novo nasce em about:blank (ou o stream fica preso numa aba em branco): a aba do site do login
   * volta para frente, ou a página do cartão abre de novo. Uma página http(s) qualquer fica (a pessoa pode estar no SSO).
   */
  async function garantirPaginaDoLogin(est: Estado, motor: MotorNavegador): Promise<void> {
    const s = sessao(est.vista.agenteId);
    const abas = await motor.abas(s);
    const ativa = abas.find((a) => a.ativa);
    if (ativa && /^https?:/iu.test(ativa.url)) { aplicarAbas(est, abas); return; }
    const host = est.loginHost;
    const doSite = host ? abas.find((a) => /^https?:/iu.test(a.url) && itemCasaComHost(a.url, host)) : undefined;
    if (doSite) await motor.abaTrocar(s, doSite.id);
    else if (est.loginUrl) await motor.abrir(s, est.loginUrl);
    else { aplicarAbas(est, abas); return; }
    log("info", "navegador_login_reaberto", { agente_id: est.vista.agenteId, como: doSite ? "aba" : "url" });
    medir(est.vista.agenteId, { tipo: "recuperacao", acao: "reabriu_login", abas: abas.length });
    est.sessao.invalidar();
    await atualizarAbasDe(est, motor);
    renovarVista(est);
  }

  /**
   * Fecha o Chrome do bot: as abas ficam guardadas e o perfil guarda os logins (D0). `seguir` (XUM-67, revisão) é
   * conferido depois da lista das abas, que espera a fila do motor: o watchdog não fecha o Chrome se um turno ou a pessoa
   * chegou nesse meio-tempo. false = não pausou.
   */
  async function pausar(est: Estado, motivo: "pausou_ocioso" | "cedeu_vaga" | "pausou_recursos", seguir?: () => boolean): Promise<boolean> {
    const motor = motorDe(est);
    const abas = await motor?.abas(sessao(est.vista.agenteId)).catch(() => null);
    if (seguir && !seguir()) return false;
    est.abasGuardadas = abasParaGuardar(est, abas ?? est.vista.abas);
    est.vivo = false;
    est.sessao.desligar();
    esquecerChromeFechado(est);
    await motor?.fechar(sessao(est.vista.agenteId)).catch((e: unknown) => log("aviso", "navegador_pausar_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
    mudar(est, { estado: "pausa", passo: null });
    medir(est.vista.agenteId, { tipo: "recuperacao", acao: motivo, abas: est.abasGuardadas.length });
    // Ponto 09 dos cenários (2026-11-22): com o Chrome fechado, o cache sai do disco (os logins ficam).
    if (motor?.limparCache && !est.vivo) await motor.limparCache(sessao(est.vista.agenteId)).catch((e: unknown) => log("aviso", "navegador_limpar_cache_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
    return true;
  }

  /**
   * Ponto 03 dos cenários (2026-11-22): com o teto cheio, o bot novo esperou 6 min porque os 4 Chromes eram de bots que já
   * tinham terminado (só pausam depois de 10 min parados). O Chrome de quem terminou há mais tempo pausa na hora e cede a
   * vaga; quem trabalha, espera alguém, está com a pessoa ou gravando uma tarefa nunca é tirado.
   */
  function quemCedeAVaga(): Estado | null {
    const livres = [...estados.values()].filter((e) => e.vivo && e.vista.lugar.tipo === "nod" && e.vista.estado === "terminou"
      && e.vista.controle === "bot" && !e.vista.pedido && !e.gravacao);
    return livres.sort((a, b) => a.vista.atividadeEm - b.vista.atividadeEm)[0] ?? null;
  }

  /**
   * O Chrome do bot conta no limite; sem vaga, o bot espera na fila (ADR-190, decisão 8). Só o lugar "nod" tem limite.
   * `medirReligar`: o bot (e a ação aprovada) não abre o Chrome aqui, o daemon abre no primeiro comando, então o religar
   * conta já na vaga. Revisão do XUM-70: o `ligar` da pessoa abre e confere, e conta o religar só quando o Chrome abriu.
   */
  async function vaga(est: Estado, medirReligar = true): Promise<boolean> {
    if (est.vivo) return true;
    if (est.vista.lugar.tipo === "nod") {
      const vivos = () => [...estados.values()].filter((e) => e.vivo && e.vista.lugar.tipo === "nod").length;
      if (vivos() >= max) await pausarOciosos();
      if (vivos() >= max) { const cede = quemCedeAVaga(); if (cede) await pausar(cede, "cedeu_vaga"); }
      if (vivos() >= max) return false;
    }
    // XUM-70: o Chrome volta depois de uma pausa ou de cair (o primeiro de todos não é recuperação).
    if (medirReligar && (est.vista.estado === "pausa" || est.vista.estado === "erro")) medir(est.vista.agenteId, { tipo: "recuperacao", acao: "religou", abas: est.abasGuardadas.length });
    est.vivo = true;
    mudar(est, { estado: "ligando", erro: null });
    return true;
  }

  const resposta = (conteudo: unknown, isError = false): ResultadoChamada => ({ ok: true, conteudo: JSON.stringify(redigirDadosSensiveis(conteudo, "sensivel")), confianca: "nao_confiavel", ...(isError ? { isError: true } : {}) });

  /** A referência tem de estar na última leitura; o resto (seletor CSS) segue. */
  function conferirRef(est: Estado, alvo: unknown): void {
    if (typeof alvo !== "string" || !ehRef(alvo)) return;
    if (!est.sessao.refs && est.sessao.refsPorTamanho) throw new FalhaNavegador("alvo_invalido", `A página mudou de tamanho (a pessoa abriu a vista numa área de outro tamanho) e a referência @${ref(alvo)} é da leitura de antes. Leia de novo (navegador_ler) e use uma referência da leitura nova.`);
    if (!est.sessao.refs || !Object.hasOwn(est.sessao.refs, ref(alvo))) throw new FalhaNavegador("alvo_invalido", `A referência @${ref(alvo)} não está na última leitura desta página. Leia de novo (navegador_ler) e use uma referência da leitura nova.`);
  }

  /**
   * O alvo como o servidor o conhece (para classificar): ref → da leitura; seletor, busca e pixel → os elementos que a
   * página mostra agora (XUM-57). Sem como ver o que o clique atinge, o alvo é opaco (pior caso), nunca livre.
   */
  async function resolverAlvo(c: Contexto, ferramenta: string, args: Record<string, unknown>): Promise<AlvoResolvido | null> {
    const host = hostDe(c.est.sessao.url);
    const s = sessao(c.plano.agenteId);
    const opaco: AlvoResolvido = { papel: PAPEIS_DE_ACAO_NO_CSS, nome: ROTULO_OPACO, host, opaco: true };
    /** Pelo seletor, pela busca e pelo pixel, o elemento conta como botão (o pior caso), menos o campo de digitar. */
    const comoBotao = (a: AlvoLido): AlvoResolvido => ({ papel: a.editavel ? "textbox" : PAPEIS_DE_ACAO_NO_CSS, nome: a.nome, host });
    const naPagina = async (js: string) => lerAlvos(await c.motor.avaliar(s, js).catch(() => null));
    if (ferramenta === "navegador_procurar") {
      if (args.acao !== "clicar") return null;
      const papel = args.por === "papel" ? String(args.valor) : PAPEIS_DE_ACAO_NO_CSS;
      const nome = typeof args.nome === "string" ? args.nome : args.por === "papel" ? "" : String(args.valor);
      // O que o bot disse continua contando, e junto vão os elementos que a busca acha na página: `find role button`
      // sem nome clica no primeiro botão, que pode ser "Pagar".
      const r = await naPagina(jsAlvosDaBusca(args.por as "texto", String(args.valor), typeof args.nome === "string" ? args.nome : null));
      if (!r || "invalido" in r) return opaco;
      return alvoMaisGrave([{ papel, nome, host }, ...r.alvos.map(comoBotao)]);
    }
    if (ferramenta === "navegador_tecla") {
      if (typeof args.tecla !== "string" || !teclaAciona(args.tecla)) return null;
      const f = await c.motor.focado(s);
      return f ? { ...f, host } : null;
    }
    if (ferramenta === "navegador_pixel") {
      if (args.acao !== "clicar") return null;
      const r = await naPagina(jsAlvoNoPonto(Number(args.x), Number(args.y)));
      if (!r || "invalido" in r || r.opaco) return opaco;
      return alvoMaisGrave(r.alvos.map(comoBotao));
    }
    if ((ferramenta !== "navegador_clicar" && ferramenta !== "navegador_baixar") || typeof args.alvo !== "string") return null;
    if (ehRef(args.alvo)) {
      const r = c.est.sessao.refs?.[ref(args.alvo)];
      return r ? { ...r, host } : null;
    }
    const r = await naPagina(jsAlvosDoSeletor(args.alvo));
    if (r && !("invalido" in r) && r.alvos.length) return alvoMaisGrave(r.alvos.map(comoBotao));
    // Seletor que o CSS do navegador não lê (o agent-browser aceita outras sintaxes) ou que não casa aqui (shadow DOM):
    // o texto do elemento pelo motor, como antes. Se nem o motor o acha e a página respondeu, não há o que clicar.
    const texto = await c.motor.texto(s, args.alvo).catch(() => null);
    if (texto !== null) return { papel: PAPEIS_DE_ACAO_NO_CSS, nome: texto.slice(0, 200), host };
    return r && !("invalido" in r) ? null : opaco;
  }

  /** L3: o nod pôs um segredo nesta página; a página fica lembrada para a volta pelo histórico (QA-210). */
  function travarSegredo(est: Estado, url: string): void {
    est.urlDoSegredo = url;
    est.paginasComSegredo.add(paginaSemFragmento(url));
    mudar(est, { segredoNaPagina: true });
  }

  /**
   * XUM-69 (medido no Chromium real, e2e das falhas críticas): a trava entrava só DEPOIS de digitar, e a vista ao vivo
   * mandava os quadros do meio da digitação, com o código (ou a senha) no campo. Agora trava ANTES de o segredo tocar a
   * página. Devolve como desfazer, para quando nada secreto chegou a ela (só o usuário preenchido): volta ao que era.
   */
  function travarAntesDePreencher(est: Estado, url: string): () => void {
    const antes = { url: est.urlDoSegredo, pagina: est.paginasComSegredo.has(paginaSemFragmento(url)), naVista: est.vista.segredoNaPagina };
    travarSegredo(est, url);
    return () => {
      est.urlDoSegredo = antes.url;
      if (!antes.pagina) est.paginasComSegredo.delete(paginaSemFragmento(url));
      mudar(est, { segredoNaPagina: antes.naVista });
    };
  }

  /**
   * Confere o segredo na página contra a URL de agora: trava na aba que está nela. Revisto em 2026-11-23 (QA-204): abrir
   * outra aba e voltar soltava a trava e o `navegador_avaliar` lia a senha que o cofre preencheu; agora ela só sai quando
   * nenhuma aba está mais na página do segredo (sem a lista das abas, fica). Revisto em 2026-11-25 (QA-210): abrir outra
   * URL e voltar pelo histórico trazia a página do bfcache com a senha no campo e a trava já tinha saído; numa página em
   * que o nod já pôs segredo, a trava volta se algum campo ainda tem valor (sem a resposta, volta também).
   */
  async function segredoTrava(c: Contexto): Promise<boolean> {
    if (!c.est.urlDoSegredo && c.est.paginasComSegredo.size === 0) return false;
    const s = sessao(c.plano.agenteId);
    const url = await c.motor.url(s).catch(() => c.est.sessao.url);
    c.est.sessao.confirmarUrl(url);
    if (c.est.urlDoSegredo) {
      if (segredoAindaNaPagina(c.est.urlDoSegredo, url)) return true;
      const abas = await c.motor.abas(s).catch(() => null);
      if (abas && !segredoEmAlgumaAba(c.est.urlDoSegredo, abas)) {
        c.est.urlDoSegredo = null;
        mudar(c.est, { segredoNaPagina: false });
      }
    }
    // A URL mudou, mas a página de agora pode ainda guardar o segredo: a página lembrada voltou pelo histórico com o campo
    // cheio (QA-210), ou a mesma página trocou a URL sem recarregar (pushState de SPA) e o campo que o nod marcou segue
    // com valor (QA-214). Sem resposta: trava (só a página lembrada fica travada pela URL).
    const lembrada = c.est.paginasComSegredo.has(paginaSemFragmento(url));
    const preenchido = await c.motor.avaliar(s, lembrada ? JS_CAMPO_PREENCHIDO : JS_SEGREDO_MARCADO).catch(() => null);
    if (preenchido === false) return false;
    if (preenchido === true || lembrada) travarSegredo(c.est, url);
    return true;
  }

  /**
   * XUM-60: a última catraca antes de qualquer operação no motor. A entrada da tool também confere o controle, mas ele
   * pode mudar enquanto um script resolve o alvo ou enquanto uma aprovação volta. Todos os caminhos — chamada direta,
   * passo de lote e ação aprovada — chegam aqui imediatamente antes do efeito. A proteção de segredo mora no mesmo
   * ponto: qualquer leitura, imagem ou avaliação falha fechada; ações explícitas para concluir o formulário continuam.
   */
  async function bloqueioDoNucleo(c: Contexto, ferramenta: NomeFerramentaNavegador, conferirSegredo = false): Promise<Saida | null> {
    if (!botPodeAgir(c.est.vista.controle)) {
      if (c.est.vista.controle !== "pessoa" || c.est.vista.pedido) return { conteudo: AGUARDANDO_PESSOA, isError: true };
      // Como na entrada da chamada: o turno que esbarrou nela espera, e devolver (ou o prazo parado) o retoma.
      c.est.turnoEsperando = c.plano.turnoId;
      return { conteudo: PESSOA_NO_CONTROLE, isError: true };
    }
    if (conferirSegredo && LEEM_A_PAGINA.has(ferramenta) && await segredoTrava(c)) return { conteudo: SEGREDO_NA_PAGINA, isError: true };
    return null;
  }

  async function atualizarAbasDe(est: Estado, motor: MotorNavegador): Promise<void> {
    const abas = await motor.abas(sessao(est.vista.agenteId)).catch(() => null);
    if (abas) aplicarAbas(est, abas);
  }
  const atualizarAbas = (c: Contexto) => atualizarAbasDe(c.est, c.motor);

  /**
   * NOD-507 (01/12, o QR do WhatsApp que não aparecia no Mac): a vista mostrava o feed do LinkedIn, uma aba "about:blank"
   * e nenhum QR. O stream do agent-browser pode ficar preso na aba anterior depois de `tab new` (visto no Windows em
   * 25/11), e o `navegador_abrir` com `nova_aba` e o pedido de ajuda não traziam a aba do bot para frente. Selecionar de
   * novo a aba ativa prende o stream a ela; `abas` e `abaTrocar` já são operações do app do Mac, então vale sem release.
   * Falhar aqui não desfaz nada (a aba continua aberta; a vista só demora a acompanhar).
   */
  async function focarAbaAtiva(est: Estado, motor: MotorNavegador): Promise<void> {
    if (!est.vivo) return;
    const s = sessao(est.vista.agenteId);
    try {
      const abas = await motor.abas(s);
      // XUM-65 (revisão): a janela que fechou é vista antes de a aba nova virar o alvo; senão a volta à aba de origem se
      // perdia quando o próprio bot fechava o popup (`navegador_abas fechar`).
      notarJanelas(est, abas);
      // XUM-89: com outras conversas no mesmo Chrome, a aba que vem para frente é a deste contexto (fechar uma aba faz o
      // Chrome ativar a vizinha, que pode ser de outra conversa).
      const minhas = doContexto(est, abas);
      const ativa = minhas.find((a) => a.ativa) ?? (est.sessao.contextos() > 1 ? minhas.find((a) => a.id === est.sessao.abaId) ?? minhas[0] : undefined);
      if (ativa) {
        await motor.abaTrocar(s, ativa.id);
        est.sessao.confirmar(ativa, ativa.url);
      }
      aplicarAbas(est, ativa && !ativa.ativa ? abas.map((a) => ({ ...a, ativa: a.id === ativa.id })) : abas, ativa !== undefined);
    } catch (e) {
      log("aviso", "navegador_focar_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" });
    }
  }

  /**
   * XUM-52: prende o daemon à aba que `abas` anuncia como ativa e confirma o target na sessão autoritativa antes de
   * qualquer leitura ou ação. Fecha a divergência gate → agent-browser → target real. Quando a sessão já confirmou esta
   * aba e o target responde a mesma URL, não reseleciona (não gera quadro nem geração nova à toa).
   */
  async function reconciliarAbaAtiva(est: Estado, motor: MotorNavegador, pastaDoBot?: string): Promise<{ abas: readonly AbaMotor[]; religou: boolean }> {
    const s = sessao(est.vista.agenteId, pastaDoBot);
    const comecou = agora();
    const antes = { abaId: est.sessao.abaId, targetId: est.sessao.targetId };
    // XUM-70: o que a reconciliação achou e fez, com a sessão de antes; nunca a URL (só se ela batia).
    const medirReconciliacao = (r: { abas: readonly AbaMotor[]; religou: boolean }, anunciada: AbaMotor | null, escolhida: AbaMotor | null, urlDoTarget: string) => {
      medir(est.vista.agenteId, { tipo: "reconciliacao", divergencia: divergenciaDaAba({ sessao: antes, anunciada, escolhida, urlDoTarget }), religou: r.religou, abas: r.abas.length, duracao_ms: agora() - comecou, geracao: est.sessao.geracao, aba: est.sessao.abaId, target: est.sessao.targetId });
      return r;
    };
    let todas = await motor.abas(s);
    const anunciada = todas.find((a) => a.ativa) ?? null;
    // XUM-65: a janela que o site abriu entra no registro antes da escolha; o popup em about:blank é transitório (não
    // perde para a aba de origem) e a janela-alvo que fechou devolve o alvo à aba que a abriu.
    notarJanelas(est, todas);
    // XUM-89: a escolha fica nas abas do contexto da frente; a "página útil" de outra conversa nunca vira o alvo desta.
    let abas = doContexto(est, todas);
    let ativa = escolherAlvo(est.janelas, abas, agora()) ?? (est.sessao.contextos() > 1 ? abas.find((a) => a.id === est.sessao.abaId) ?? abas[0] : undefined);
    const voltando = ativa !== undefined && ativa.id === est.janelas.voltarPara;
    if (!ativa) {
      const url = await motor.url(s).catch(() => "");
      est.sessao.confirmar(null, url);
      aplicarAbas(est, todas, true);
      return medirReconciliacao({ abas, religou: false }, anunciada, null, url);
    }
    const urlDoTarget = await motor.url(s).catch(() => "");
    // XUM-70: o mesmo id de aba com outro target do Chrome (o Chrome reabriu por baixo) não é a mesma página: a geração
    // muda e a sessão confirma o target novo, em vez de seguir presa ao velho a cada chamada.
    const mesmoTarget = ativa.targetId === undefined || ativa.targetId === est.sessao.targetId;
    if (!voltando && ativa.ativa && est.sessao.targetId !== null && est.sessao.abaId === ativa.id && mesmoTarget && urlDoTarget !== "" && urlDoTarget === ativa.url) {
      if (est.sessao.confirmarUrl(urlDoTarget)) notarUrl(est, urlDoTarget);
      aplicarAbas(est, todas, true);
      return medirReconciliacao({ abas, religou: false }, anunciada, ativa, urlDoTarget);
    }
    await motor.abaTrocar(s, ativa.id);
    if (voltando) est.janelas = voltaFeita(est.janelas);
    todas = await motor.abas(s);
    abas = doContexto(est, todas);
    const escolhida = ativa;
    ativa = abas.find((a) => a.ativa) ?? abas.find((a) => a.id === escolhida.id) ?? escolhida;
    const confirmada = await motor.url(s).catch(() => "");
    est.sessao.confirmar(ativa, confirmada || ativa.url);
    notarUrl(est, est.sessao.url);
    aplicarAbas(est, todas, true);
    return medirReconciliacao({ abas, religou: true }, anunciada, escolhida, urlDoTarget);
  }

  /**
   * XUM-89: as abas do motor que o contexto da frente enxerga (as dele e as janelas que elas abriram). Com um contexto só,
   * todas, como antes. Adota as novas antes de filtrar: a aba que o nod acabou de abrir para ele já é dele.
   */
  function doContexto<A extends { id: string }>(est: Estado, abas: readonly A[]): A[] {
    est.sessao.adotarAbas(abas, abertaPorDe(est));
    return est.sessao.contextos() > 1 ? est.sessao.abasDaFrente(abas) : [...abas];
  }

  /** XUM-89: as abas da vista do contexto da frente, na ordem da vista (a numeração que o bot vê em navegador_abas). */
  const abasDoBot = (est: Estado): readonly AbaNavegador[] => (est.sessao.contextos() > 1 ? est.sessao.abasDaFrente(est.vista.abas) : est.vista.abas);

  /**
   * NOD-507: medido em 2026-12-01 (agent-browser 0.43.0): selecionar de novo a aba que já está ativa não gera quadro numa
   * página parada (o QR), mas o stream manda o quadro da página atual a quem conecta. A vista reabre o stream depois de o
   * pedido ou a aba nova já estarem na vista, para a web (que solta o quadro velho nessas horas) receber um quadro novo.
   */
  function renovarVista(est: Estado): void {
    try { o.renovarVista?.(est.escopo, est.vista.agenteId); } catch (e) { log("aviso", "navegador_renovar_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }); }
  }
  /** XUM-15: o print adiantado (antes de trazer a aba e do pedido); falhar não muda nada. */
  function adiantarImagem(est: Estado): void {
    try { o.adiantarImagem?.(est.escopo, est.vista.agenteId); } catch (e) { log("aviso", "navegador_adiantar_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }); }
  }

  /**
   * As abas de agora (do motor ou do stream ao vivo): a URL ativa mudou, as referências e o segredo na página caem (L3) e,
   * gravando, a página nova vira "Abriu …". Só avisa a web se algo mudou.
   */
  function aplicarAbas(est: Estado, abas: readonly AbaMotor[], targetConfirmado = false): boolean {
    const janela = notarJanelas(est, abas);
    est.sessao.adotarAbas(abas, abertaPorDe(est));
    const ativaNoMotor = abas.find((a) => a.ativa);
    // XUM-89: a aba de outra conversa na frente do Chrome (o instante entre a troca e a operação dela, visto pelo stream)
    // não vira a aba deste contexto: nem a sessão nem a gravação a observam.
    const ativa = ativaNoMotor && est.sessao.ehDaFrente(ativaNoMotor.id) ? ativaNoMotor : undefined;
    const urlAnterior = est.sessao.url;
    if (!targetConfirmado && (ativa || !ativaNoMotor)) est.sessao.observar(ativa ?? null);
    if (ativa && ativa.url !== urlAnterior) {
      est.seletorArquivo = null;
      notarUrl(est, ativa.url);
      est.campo = null;
      if (est.urlDoSegredo && !segredoEmAlgumaAba(est.urlDoSegredo, abas)) { est.urlDoSegredo = null; mudar(est, { segredoNaPagina: false }); }
      if (/^https?:/i.test(ativa.url)) registrar(est, { tipo: "abriu", url: ativa.url });
      oferecerGuardar(est, ativa.url);
    }
    // XUM-89: com mais de uma conversa no Chrome, cada aba diz de quem é (a vista as agrupa e mostra a da frente).
    const donos = new Set(abas.map((a) => est.sessao.donoDaAba(a.id)));
    const rotular = donos.size > 1;
    const novas = abas.map((a) => {
      const de = rotular ? est.rotulos.get(est.sessao.donoDaAba(a.id) ?? "") : undefined;
      return { ...abaDaVista({ ...a, ativa: a.id === est.sessao.abaId }), ...(de ? { de } : {}) };
    });
    if (JSON.stringify(novas) !== JSON.stringify(est.vista.abas)) mudar(est, { abas: novas });
    atualizarAvisoJanela(est, abas);
    return janela;
  }

  /**
   * XUM-65: registra as janelas que abriram e fecharam desde a última observação (motor ou stream). A janela do site
   * vira aviso na vista ("Janela nova") e fica pendente para o próximo resultado do bot. Devolve true quando uma janela
   * do site abriu ou fechou (quem não está no meio de uma ferramenta prende o stream nela).
   */
  function notarJanelas(est: Estado, abas: readonly AbaMotor[]): boolean {
    const o = observarJanelas(est.janelas, abas, est.sessao.abaId, agora(), est.origemProxima);
    est.janelas = o.registro;
    let mudou = false;
    for (const j of o.abertas) {
      if (j.origem !== "pagina") continue;
      mudou = true;
      est.janelaPendente = { tipo: "abriu", id: j.id };
      est.avisoJanela = j.id;
      log("info", "navegador_janela_nova", { agente_id: est.vista.agenteId, aba: j.id, aberta_por: j.abertaPor });
    }
    for (const j of o.fechadas) {
      if (j.origem !== "pagina") continue;
      mudou = true;
      const voltou = est.janelas.voltarPara;
      // A janela que abriu e fechou antes de o bot saber dela não vira dois avisos: só o "fechou" importa.
      if (est.janelaPendente?.tipo !== "abriu" || est.janelaPendente.id !== j.id || voltou !== null) est.janelaPendente = { tipo: "fechou", voltouPara: voltou };
      else est.janelaPendente = null;
      if (est.avisoJanela === j.id) { est.avisoJanela = null; if (est.vista.aviso?.tipo === "janela_nova") mudar(est, { aviso: null }); }
      log("info", "navegador_janela_fechou", { agente_id: est.vista.agenteId, aba: j.id, voltou_para: voltou });
    }
    return mudou;
  }

  /** XUM-65: o aviso "Janela nova" da vista diz o site da janela (about:blank: "carregando") e some quando ela fecha. */
  function atualizarAvisoJanela(est: Estado, abas: readonly AbaMotor[]): void {
    if (est.avisoJanela === null) return;
    const aba = abas.find((a) => a.id === est.avisoJanela);
    if (!aba) { est.avisoJanela = null; if (est.vista.aviso?.tipo === "janela_nova") mudar(est, { aviso: null }); return; }
    const host = /^https?:/iu.test(aba.url) ? siteLegivel(hostDe(aba.url)) : "";
    const texto = host ? `${host} abriu numa janela nova. O navegador está nela e volta para a aba de antes quando ela fechar.` : "O site está abrindo uma janela nova (login ou autorização). O navegador vai para ela e volta para a aba de antes quando ela fechar.";
    if (est.vista.aviso?.tipo === "janela_nova" && est.vista.aviso.texto === texto) return;
    mudar(est, { aviso: { tipo: "janela_nova", texto, acao: null, em: agora() } });
  }

  /** XUM-65: o que a ação conta ao bot sobre a janela do site que abriu ou fechou (uma vez, no próximo resultado). */
  function contarJanela(est: Estado, conteudo: Record<string, unknown>): Record<string, unknown> {
    const p = est.janelaPendente;
    if (!p) return conteudo;
    est.janelaPendente = null;
    const doBot = abasDoBot(est);
    const numero = (id: string | null) => { const i = id === null ? -1 : doBot.findIndex((a) => a.id === id); return i < 0 ? null : i + 1; };
    const antes = typeof conteudo.instrucao === "string" ? ` ${conteudo.instrucao}` : "";
    if (p.tipo === "abriu") {
      const aba = doBot.find((a) => a.id === p.id);
      if (!aba) return conteudo;
      const j = est.janelas.janelas.get(p.id);
      const carregando = aba.url === "about:blank";
      const n = numero(p.id);
      return { ...conteudo, janela_nova: { aba: n, url: aba.url, aberta_por: numero(j?.abertaPor ?? null), carregando, atual: aba.id === est.sessao.abaId },
        instrucao: `O site abriu uma janela nova (aba ${n ?? "nova"}, popup de login ou autorização)${aba.id === est.sessao.abaId ? " e o navegador está nela" : ""}${carregando ? "; ela ainda está carregando: espere (navegador_esperar) e" : "."} Leia a página (navegador_ler) e continue nela. Quando ela fechar, o navegador volta sozinho para a aba de origem.${antes}` };
    }
    const n = numero(p.voltouPara);
    return { ...conteudo, janela_fechou: { voltou_para: n },
      instrucao: `A janela do site fechou${n !== null ? ` e o navegador voltou para a aba de origem (aba ${n})` : ""}. Leia a página de novo (navegador_ler) antes do próximo passo.${antes}` };
  }

  /**
   * XUM-65: as abas da pausa sem as janelas do site (a URL de OAuth carrega code/state; o popup não volta sozinho) e sem a
   * aba que está no OAuth na mesma aba (revisão: o redirect para o login ou a volta com `?code=` também carregam credencial).
   */
  function abasParaGuardar(est: Estado, abas: readonly { id: string; url: string }[]): string[] {
    return abas.filter((a) => !ehJanelaDoSite(est.janelas, a.id)).map((a) => a.url).filter((u) => enderecoPermitido(u) && guardavelNaPausa(u)).slice(0, ABAS_GUARDADAS_MAX);
  }

  /** XUM-65: o Chrome fechou (pausa, troca de lugar) ou religou: o registro recomeça e o aviso da janela some. */
  function esquecerJanelas(est: Estado): void {
    est.janelas = registroVazio();
    est.janelaPendente = null;
    est.origemProxima = "pagina";
    if (est.avisoJanela !== null) { est.avisoJanela = null; if (est.vista.aviso?.tipo === "janela_nova") mudar(est, { aviso: null }); }
  }

  /**
   * QA do XUM-69: o Chrome que o nod fechou de propósito (a pessoa encerrou ou desligou, pausa por ociosidade, troca de
   * lugar) leva junto a marca da aba travada e a página de antes. Sem isto, o Chrome religado em about:blank fazia a
   * leitura dizer "o navegador fechou sozinho (travou)" ou `aba_travou` a cada passo, quando quem fechou foi a pessoa. A
   * queda no meio de um passo (`indisponivel`) não passa por aqui: lá o `navegador_reiniciou` é verdade.
   */
  function esquecerChromeFechado(est: Estado): void {
    esquecerJanelas(est);
    est.ultimaPagina = null;
    est.abaTravada = null;
  }

  /** XUM-65: a aba que o nod abre (abaNova, `nova_aba`) não é janela do site: sem aviso nem "janela_nova" para o bot. */
  async function abrindoPeloNod<T>(est: Estado, fn: () => Promise<T>): Promise<T> {
    est.origemProxima = "nod";
    // Revisão: a aba que o nod escolheu vale mais que uma volta pendente à aba de origem (o popup fechou sem ninguém ver).
    try { return await fn(); } finally { est.origemProxima = "pagina"; est.janelas = voltaFeita(est.janelas); }
  }

  /**
   * XUM-65: a janela do site abriu ou fechou sem ferramenta no meio (a pessoa no controle clicou "Entrar com o Google",
   * o popup fechou sozinho): o alvo e o stream vão para ela (ou voltam à aba de origem) na hora.
   */
  function seguirJanela(est: Estado): void {
    const motor = motorDe(est);
    if (!motor || !est.vivo) return;
    // Revisão: com uma ferramenta do bot no meio (ou outra reconciliação andando), a troca de aba fica para o fim dela.
    if (est.ferramentasEmCurso > 0 || est.seguindo) { est.seguirDepois = true; return; }
    est.seguirDepois = false;
    est.seguindo = reconciliarAbaAtiva(est, motor).then(() => renovarVista(est))
      .catch((e: unknown) => { log("aviso", "navegador_seguir_janela_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }); })
      .finally(() => { est.seguindo = null; if (est.seguirDepois && est.ferramentasEmCurso === 0) seguirJanela(est); });
  }

  /**
   * XUM-65 (revisão): a ferramenta do bot (ou a ação aprovada) fala com o Chrome sem a reconciliação do stream no meio:
   * espera a que já anda e adia a que chegar até ela acabar.
   */
  async function comFerramenta<T>(est: Estado, fn: () => Promise<T>): Promise<T> {
    est.ferramentasEmCurso++;
    try {
      if (est.seguindo) await est.seguindo;
      return await fn();
    } finally {
      est.ferramentasEmCurso--;
      if (est.ferramentasEmCurso === 0 && est.seguirDepois) seguirJanela(est);
    }
  }

  /**
   * XUM-65: o clique que abriu a janela do site. A janela nasce em about:blank e navega logo depois: espera um pouco ela
   * sair do branco, prende o alvo e o stream nela e o resultado conta ao bot.
   */
  async function conferirJanelaNova(c: Contexto): Promise<void> {
    const s = sessao(c.plano.agenteId, c.plano.pastaDoBot);
    const abas = await c.motor.abas(s).catch(() => null);
    if (!abas) return;
    // Revisão: só o registro, sem `observar` (que soltaria o target e faria o próximo passo reselecionar a aba depois de
    // todo clique que navega). E decide pelo que o bot ainda não sabe, não pelo que esta observação mudou: o stream pode
    // ter visto o popup durante o clique.
    notarJanelas(c.est, abas);
    if (c.est.janelaPendente === null && c.est.janelas.voltarPara === null) return;
    for (let i = 0; i < 3; i++) {
      const pendente = c.est.janelaPendente;
      if (pendente?.tipo !== "abriu") break;
      const atual = (await c.motor.abas(s).catch(() => null))?.find((a) => a.id === pendente.id);
      if (!atual || !janelaEmBrancoTransitoria(c.est.janelas, atual, agora())) break;
      await new Promise((ok) => setTimeout(ok, msCarregar));
    }
    await reconciliarAbaAtiva(c.est, c.motor, c.plano.pastaDoBot);
    renovarVista(c.est);
  }

  const vistaDaGravacao = (est: Estado): GravacaoNavegador | null => (est.gravacao ? { desde: est.gravacao.desde, passos: passosDaGravacao(est.gravacao), parou: est.parou } : null);

  /** Um passo da gravação, só com a pessoa no controle (T). Igual ao anterior (o mesmo campo, a mesma página) não muda nada. */
  function registrar(est: Estado, e: EventoGravado): void {
    if (!est.gravacao || est.vista.controle !== "pessoa") return;
    const r = gravar(est.gravacao, e, agora());
    if (r.gravacao === est.gravacao && r.parou === est.parou) return;
    est.gravacao = r.gravacao;
    est.parou = r.parou ?? est.parou;
    mudar(est, { gravacao: vistaDaGravacao(est) });
  }

  /** Devolver no meio (ou Descartar) joga a gravação fora, mas a guarda 10 s para o Desfazer. */
  function descartarGravacao(est: Estado): void {
    if (!est.gravacao) return;
    const ate = agora() + DESFAZER_DESCARTE_MS;
    est.descartada = { gravacao: est.gravacao, ate };
    const passos = est.gravacao.eventos.length;
    est.gravacao = null;
    est.parou = null;
    est.campo = null;
    mudar(est, { gravacao: null, descarte: { passos, ate } });
  }

  /** L5: o que a pessoa digitou sai da memória (guardou, disse não, venceu os 5 min ou começou outro login). */
  function limparCaptura(est: Estado): void {
    if (!est.captura && !est.vista.ofertaGuardar) return;
    est.captura = null;
    if (est.vista.ofertaGuardar) mudar(est, { ofertaGuardar: null });
  }

  /** A captura de agora, ou null se venceu (e aí some de vez). */
  function capturaViva(est: Estado): Captura | null {
    if (est.captura && est.captura.ate <= agora()) limparCaptura(est);
    return est.captura;
  }

  /** L5: começa a guardar (em memória, cifrado) o que a pessoa digitar no login dela; some sozinho em 5 min. */
  function comecarCaptura(est: Estado, host: string): void {
    limparCaptura(est);
    const ate = agora() + DIGITADO_DURA_MS;
    est.captura = { host, url: est.sessao.url, ate, campo: null, usuario: null, senha: null, tudo: { usuario: false, senha: false }, ofertada: false };
    const t = setTimeout(() => { if (est.captura?.ate === ate) limparCaptura(est); }, DIGITADO_DURA_MS);
    t.unref?.();
  }

  /** Uma tecla da pessoa no campo de usuário ou de senha do login dela (L5). */
  function capturar(est: Estado, campo: "usuario" | "senha", e: EntradaNavegador): void {
    const c = est.captura;
    if (!c || c.ofertada) return;
    const antes: Digitado = { texto: c[campo] ? o.decifrar(c[campo]!) : "", tudo: c.tudo[campo] };
    const depois = aplicarDigitacao(antes, e);
    if (depois.texto === antes.texto && depois.tudo === antes.tudo) return;
    c[campo] = depois.texto ? o.cifrar(depois.texto) : null;
    c.tudo[campo] = depois.tudo;
  }

  /** Os cofres para onde a oferta de guardar pode ir: o do nod sempre; os do Mac só os que a pessoa usa, com o Mac ligado. */
  function destinosDeGuardar(escopo: Escopo): FonteCofre[] {
    const vistos = fontesVistas.get(chavePessoa(escopo)) ?? new Set<FonteCofre>();
    const comMac = o.mac?.maquina(escopo) ? (["1password", "bitwarden"] as const).filter((f) => vistos.has(f)) : [];
    return ["nod", ...comMac];
  }

  /** L5: a página mudou depois de a pessoa digitar uma senha no login dela: a vista ganha a linha "Guardar no cofre?". */
  function oferecerGuardar(est: Estado, url: string): void {
    const c = capturaViva(est);
    if (!c || c.ofertada || !c.senha || url === c.url) return;
    c.ofertada = true;
    c.campo = null;
    mudar(est, { ofertaGuardar: { site: siteLegivel(c.host), usuario: c.usuario ? o.decifrar(c.usuario) : "", destinos: destinosDeGuardar(est.escopo), ate: c.ate } });
  }

  /**
   * As opções do cartão de login (L1): os logins do cofre do nod que casam com o site e, com o Mac ligado, os do 1Password e
   * do Bitwarden que o app achou (sem segredo). Com o Mac desligado, os do Mac vistos por último aparecem cinza (M4).
   */
  async function montarOpcoes(escopo: Escopo, agenteId: string, host: string): Promise<{ opcoes: OpcaoLogin[]; podeTrazerDoChrome: boolean }> {
    if (!host) return { opcoes: [], podeTrazerDoChrome: false };
    const doNod: OpcaoLogin[] = (await o.dentro(escopo, (d) => d.repos.cofreLogins.listar()))
      .filter((l) => itemCasaComHost(l.site, host))
      .map((l) => ({ fonte: "nod", ref: l.id, rotulo: rotuloDoItem(siteLegivel(l.site), l.usuario), disponivel: true }));
    const chave = `${chavePessoa(escopo)}:${dominioRegistravel(host)}`;
    const macLigado = o.mac?.maquina(escopo) ?? null;
    let doMac: OpcaoLogin[] = [];
    if (o.mac && macLigado) {
      const lista = await o.mac.listar(escopo, agenteId, host);
      if (lista) {
        doMac = lista;
        opcoesDoMacVistas.set(chave, lista.map((x) => ({ ...x })));
        const vistas = fontesVistas.get(chavePessoa(escopo)) ?? new Set<FonteCofre>();
        for (const x of lista) vistas.add(x.fonte);
        fontesVistas.set(chavePessoa(escopo), vistas);
      } else doMac = opcoesDoMacVistas.get(chave) ?? [];
    } else {
      doMac = (opcoesDoMacVistas.get(chave) ?? []).map((x) => ({ fonte: x.fonte, ref: x.ref, rotulo: x.rotulo, disponivel: false, motivoIndisponivel: textos(escopo).semAparelho }));
    }
    // No PC (2026-11-23) a opção vem pela extensão do nod no Chrome da pessoa (o perfil do dia a dia prende os cookies ao
    // Chrome, "v20"); sem a extensão, o motor responde com o que fazer (instalar a extensão).
    return { opcoes: ordenarOpcoes([...doMac, ...doNod]).slice(0, OPCOES_MAX), podeTrazerDoChrome: macLigado !== null };
  }

  function dispensarVista(est: Estado): void {
    est.assumidoEm = null;
    est.entradaPessoaEm = null;
    est.turnoEsperando = null;
    est.loginHost = null;
    est.loginEmCurso = null;
    limparCaptura(est);
    mudar(est, { controle: "bot", pedido: null, devolveEm: null, atividadeEm: agora() });
  }

  /** O pedido aberto com esta decisão (e ainda aberto no banco), de um dos tipos, ou o erro de estado para a rota. */
  async function pedidoAberto<T extends PedidoDaVistaNavegador["tipo"]>(escopo: Escopo, est: Estado, decisaoId: string, tipos: readonly T[]): Promise<Extract<PedidoDaVistaNavegador, { tipo: T }>> {
    const p = est.vista.pedido;
    if (!p || !(tipos as readonly string[]).includes(p.tipo) || p.decisaoId !== decisaoId) throw new ErroDeDominio("estado_invalido", { cause: "sem_pedido" });
    const aberta = await o.dentro(escopo, async (d) => {
      const decisao = await d.repos.decisoes.buscar(decisaoId);
      return decisao !== null && (decisao.estado === "pendente" || decisao.estado === "reaberta");
    });
    if (!aberta) { if (est.vista.pedido?.decisaoId === decisaoId) dispensarVista(est); throw new ErroDeDominio("estado_invalido", { cause: "sem_pedido" }); }
    if (est.vista.pedido?.decisaoId !== decisaoId) throw new ErroDeDominio("estado_invalido", { cause: "sem_pedido" });
    return p as Extract<PedidoDaVistaNavegador, { tipo: T }>;
  }

  /** O pedido fecha com a frase e o bot retoma; a vista volta ao bot. */
  async function fecharPedido(est: Estado, decisaoId: string, texto: string): Promise<void> {
    await pedidoAberto(est.escopo, est, decisaoId, ["login", "ajuda"]);
    mudar(est, { controle: "bot", pedido: null, atividadeEm: agora() });
    est.loginHost = null;
    await (o.retomarPedido ?? retomarDoPedido)(est.escopo, decisaoId, texto);
  }

  /** O motor com o Chrome aberto e a URL de agora (o login e o código mexem na página que está lá). */
  async function motorAberto(est: Estado): Promise<{ motor: MotorNavegador; url: string }> {
    const motor = motorDe(est);
    if (!motor) throw new ErroDeDominio("estado_invalido", { cause: "indisponivel" });
    if (!est.vivo) throw new ErroDeDominio("estado_invalido", { cause: "desligado" });
    await reconciliarAbaAtiva(est, motor);
    const url = est.sessao.url;
    notarUrl(est, url);
    return { motor, url };
  }

  /**
   * 2026-11-23: a URL de agora. Guarda o último site fora do login do Google e liga/desliga o `googleRecusou` da vista (a
   * recusa do Google "pode não ser seguro"), que a conversa mostra com "Trazer do meu Chrome".
   */
  function notarUrl(est: Estado, url: string): void {
    const host = /^https?:/iu.test(url) ? hostDe(url) : "";
    if (host && !ehLoginDoGoogle(host)) est.siteAntesDoGoogle = host;
    const recusou = googleRecusouOLogin(url) ? { site: est.siteAntesDoGoogle ?? "" } : null;
    const agora = est.vista.googleRecusou ?? null;
    if (recusou?.site !== agora?.site || (recusou === null) !== (agora === null)) mudar(est, { googleRecusou: recusou });
  }

  /** O erro do cartão de login: o pedido volta a "escolher" com a frase (a da máquina, quando ela diz o que fazer). */
  function erroNoLogin(est: Estado, decisaoId: string, causa: string, frase?: string): void {
    const p = est.vista.pedido;
    if (p?.tipo !== "login" || p.decisaoId !== decisaoId) return;
    mudar(est, { pedido: { ...p, etapa: "escolher", erro: frase ?? (causa === "indisponivel" ? textos(est.escopo).aparelhoDesligado : ERRO_LOGIN[causa] ?? ERRO_LOGIN.acao_falhou!), ...(causa === "sem_cookies" ? { chromeSemSessao: true } : {}) } });
  }

  /** Depois de preencher: a trava do segredo (L3) e o pedido fechado com a frase para o bot (sem valor nenhum). */
  async function depoisDePreencher(est: Estado, decisaoId: string, url: string, r: { usuario: boolean; senha: boolean }, desfazer?: () => void): Promise<void> {
    const site = siteLegivel(hostDe(url));
    if (r.senha) travarSegredo(est, url);
    else desfazer?.();
    await fecharPedido(est, decisaoId, r.senha ? LOGIN_PREENCHIDO(site) : SO_USUARIO(site));
  }

  /**
   * XUM-82: depois de aplicar os cookies e recarregar, o que a página mostra decide (`conferirLogin`): URL de login ou de
   * desafio, campo de senha/código/usuário visível e sinal de sessão. A página pode estar assentando: espera `msConferirLogin`
   * antes de olhar. Falha ao olhar conta como incerto (o nod nunca afirma o login sem ver).
   */
  async function conferirLoginNaPagina(est: Estado, motor: MotorNavegador, host: string): Promise<LoginConferido> {
    const s = sessao(est.vista.agenteId);
    try {
      if (msConferirLogin > 0) await motor.esperar(s, { ms: msConferirLogin }).catch(() => undefined);
      await reconciliarAbaAtiva(est, motor).catch(() => null);
      const url = await motor.url(s);
      const campos = await motor.camposDeLogin(s).catch(() => ({ usuario: false, senha: false, codigo: false }));
      const sinal = await motor.avaliar(s, JS_SINAL_DE_SESSAO).catch(() => false);
      const r = conferirLogin({ url, senha: campos.senha, codigo: campos.codigo, usuario: campos.usuario, sessao: sinal === true }, host);
      log("info", "navegador_login_conferido", { agente_id: est.vista.agenteId, resultado: r, host_mudou: !itemCasaComHost(url, host) });
      return r;
    } catch (e) {
      log("aviso", "navegador_login_conferir_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" });
      return "incerto";
    }
  }

  /**
   * XUM-82: o controle humano do login, UMA vez, na própria página (a aba do login volta para frente, nunca um Chrome em
   * branco). É o mesmo caminho do "Entrar eu mesmo", com a frase do porquê no cartão.
   */
  async function loginPassaParaPessoa(est: Estado, decisaoId: string, frase: string): Promise<void> {
    const p = est.vista.pedido;
    if (p?.tipo !== "login" || p.decisaoId !== decisaoId) return;
    const motor = motorDe(est);
    if (motor && est.vivo) await garantirPaginaDoLogin(est, motor).catch((e: unknown) => log("aviso", "navegador_login_reabrir_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
    comecarCaptura(est, est.loginHost ?? hostDoSite(p.site));
    mudar(est, { controle: "pessoa", pedido: { ...p, etapa: "eu_mesmo", erro: frase }, atividadeEm: agora() });
    log("info", "navegador_login_para_pessoa", { agente_id: est.vista.agenteId, decisao_id: decisaoId });
  }

  /** As rotas da pessoa e o canal ao vivo: o bot tem de ser dela (o estado em memória não basta para quem chega primeiro). */
  async function conferirDona(escopo: Escopo, agenteId: string): Promise<void> {
    const agente = await o.dentro(escopo, (d) => d.repos.agentes.buscar(agenteId));
    if (!agente || agente.ownerId !== escopo.pessoaId) throw new ErroDeDominio("nao_encontrado");
  }

  /** O que só a pessoa no controle faz (a barra de endereço, as abas, recarregar). */
  function exigirPessoa(est: Estado): MotorNavegador {
    if (est.vista.controle !== "pessoa") throw new ErroDeDominio("estado_invalido", { cause: "assuma_primeiro" });
    return exigirVivo(est);
  }
  function exigirVivo(est: Estado): MotorNavegador {
    const motor = motorDe(est);
    if (!motor) throw new ErroDeDominio("estado_invalido", { cause: "indisponivel" });
    if (!est.vivo) throw new ErroDeDominio("estado_invalido", { cause: "desligado" });
    return motor;
  }

  /**
   * O lugar de agora (ADR-190, decisão 5), decidido dentro da transação de quem pede. Mudou: o Chrome do lugar velho fecha
   * (as abas ficam guardadas para o novo) — menos com a pessoa no controle, que não perde o navegador no meio. Espera: a
   * vista mostra a causa ("Seu Mac está desligado") até voltar a rodar. Desvio (a máquina fora do ar, roda no nod): a
   * conversa ganha a linha uma vez por queda.
   */
  async function decidirLugar(d: Deps, est: Estado): Promise<LugarDecidido> {
    const agenteId = est.vista.agenteId;
    const decidido: LugarDecidido = o.lugarDe ? await o.lugarDe(d, est.escopo, agenteId, est.turnoId) : { tipo: "roda", lugar: { tipo: "nod" }, desvio: null };
    if (decidido.tipo === "espera") {
      if (est.vista.controle === "pessoa" && est.vivo) return decidido;
      await soltarChrome(est);
      est.esperando = true;
      mudar(est, { estado: "erro", erro: { causa: decidido.causa, em: agora() }, passo: null, abas: [] });
      return decidido;
    }
    if (JSON.stringify(decidido.lugar) !== JSON.stringify(est.vista.lugar)) {
      if (est.vivo && est.vista.controle === "pessoa") return { tipo: "roda", lugar: est.vista.lugar, desvio: null };
      await soltarChrome(est);
      mudar(est, { lugar: decidido.lugar, abas: [], ...(est.vista.estado === "erro" || temChromeVivo(est.vista.estado) ? { estado: "desligado", erro: null } : {}) });
    }
    if (est.esperando) {
      est.esperando = false;
      mudar(est, { estado: est.vivo ? "ao_vivo" : "desligado", erro: null });
    }
    if (!decidido.desvio) est.desvioAvisado = null;
    else if (est.desvioAvisado !== decidido.desvio.maquinaId) {
      est.desvioAvisado = decidido.desvio.maquinaId;
      await (o.avisarForaDoAr ?? avisarForaDoAr)(d, agenteId, { id: decidido.desvio.maquinaId, nome: decidido.desvio.nome })
        .catch((e: unknown) => log("aviso", "navegador_aviso_fora_do_ar_falhou", { agente_id: agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
    }
    return decidido;
  }

  /** Fecha o Chrome do lugar de agora guardando as abas (o lugar mudou ou espera). */
  async function soltarChrome(est: Estado): Promise<void> {
    if (!est.vivo) return;
    const motor = motorDe(est);
    const s = sessao(est.vista.agenteId);
    const abas = abasParaGuardar(est, est.vista.abas);
    if (abas.length) est.abasGuardadas = abas;
    est.vivo = false;
    est.sessao.desligar();
    esquecerChromeFechado(est);
    await motor?.fechar(s).catch((e: unknown) => log("aviso", "navegador_trocar_lugar_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
  }

  /**
   * XUM-66: o bot pediu outro perfil no `navegador_abrir`. O Chrome do perfil de agora fecha (fechar o incógnito apaga o
   * perfil temporário dela) e nada atravessa: nem abas, nem a leitura, nem o segredo na página. O próximo comando sobe o
   * Chrome do perfil novo do zero. Nunca acontece sozinho: só com o `perfil` explícito e diferente do de agora.
   */
  async function trocarPerfil(est: Estado, novo: PerfilNavegador): Promise<void> {
    const antes = est.vista.perfil ?? "persistente";
    if (antes === novo) return;
    const motor = motorDe(est);
    const s = sessao(est.vista.agenteId);
    const vivo = est.vivo;
    est.vivo = false;
    est.sessao.desligar();
    est.abasGuardadas = [];
    est.urlDoSegredo = null;
    est.paginasComSegredo.clear();
    est.seletorArquivo = null;
    est.tamanho.aplicado = null;
    esquecerJanelas(est);
    if (vivo) await motor?.fechar(s).catch((e: unknown) => log("aviso", "navegador_trocar_perfil_falhou", { agente_id: est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
    log("info", "navegador_perfil_trocado", { agente_id: est.vista.agenteId, de: antes, para: novo });
    mudar(est, { perfil: novo, abas: [], passo: null, segredoNaPagina: false, ...(temChromeVivo(est.vista.estado) ? { estado: "desligado" } : {}) });
  }

  /** Liga o Chrome (ou o reabre da pausa com as abas guardadas). */
  const ligacoesEmCurso = new WeakMap<Estado, Promise<void>>();
  async function ligar(est: Estado): Promise<void> {
    const emCurso = ligacoesEmCurso.get(est);
    if (emCurso) return emCurso;
    const ligacao = ligarAgora(est);
    ligacoesEmCurso.set(est, ligacao);
    try { await ligacao; }
    finally { ligacoesEmCurso.delete(est); }
  }

  async function ligarAgora(est: Estado): Promise<void> {
    const motor = motorDe(est);
    if (!motor) throw new ErroDeDominio("estado_invalido", { cause: "indisponivel" });
    if (est.vivo && est.vista.estado !== "erro") return;
    // XUM-70: o Chrome volta depois de uma pausa ou de cair (o primeiro de todos não é recuperação). XUM-82: lido antes de
    // `vaga`, que já passa a vista para "ligando".
    const recuperando = est.vista.estado === "pausa" || est.vista.estado === "erro";
    const vemDeQueda = est.vista.estado === "erro";
    if (!(await vaga(est, false))) throw new ErroDeDominio("estado_invalido", { cause: "na_fila" });
    const s = sessao(est.vista.agenteId);
    const guardadas = est.abasGuardadas.length;
    // XUM-82: depois de uma queda (estado "erro"), o Chrome da máquina pode ter sobrevivido com a página do login ou o
    // popup do OAuth. Ele é reaproveitado como está; abrir as guardadas (ou about:blank) por cima apagava a página viva.
    const sobreviventes = vemDeQueda ? await motor.abas(s).catch(() => null) : null;
    const reaproveita = sobreviventes !== null && sobreviventes.some((a) => /^https?:/iu.test(a.url));
    if (!reaproveita) {
      const [primeira, ...outras] = est.abasGuardadas;
      try {
        await motor.abrir(s, primeira ?? "about:blank");
        for (const url of outras) await motor.abaNova(s, url);
      } catch (e) {
        est.vivo = false;
        mudar(est, { estado: "erro", erro: { causa: ehFalhaNavegador(e) ? e.detalhe : "o navegador não abriu", em: agora() } });
        medir(est.vista.agenteId, { tipo: "recuperacao", acao: "nao_religou", abas: guardadas });
        throw new ErroDeDominio("estado_invalido", { cause: "nao_ligou" });
      }
    }
    est.abasGuardadas = [];
    est.sessao.desligar();
    // XUM-65: as abas reabertas da pausa são a linha de base, não janelas que o site abriu. XUM-82: no Chrome reaproveitado,
    // as janelas do site continuam (o popup do OAuth que fechar devolve o alvo à aba de origem).
    if (!reaproveita) esquecerChromeFechado(est);
    else log("info", "navegador_reaproveitado", { agente_id: est.vista.agenteId, lugar: est.vista.lugar.tipo, abas: sobreviventes.length });
    await reconciliarAbaAtiva(est, motor);
    mudar(est, { estado: "ao_vivo", erro: null, passo: null, atividadeEm: agora() });
    if (recuperando) medir(est.vista.agenteId, { tipo: "recuperacao", acao: "religou", abas: guardadas });
  }

  /** Devolver/resolver fecham o pedido aberto (login, ajuda) com a frase e retomam o turno que esperava (molde do computador). */
  async function retomarDoPedido(escopo: Escopo, decisaoId: string, texto: string): Promise<void> {
    await o.dentro(escopo, async (d) => {
      const decisao = await d.repos.decisoes.buscar(decisaoId);
      if (!decisao || (decisao.estado !== "pendente" && decisao.estado !== "reaberta")) return;
      const r = await fecharComResposta(d, { decisaoId, texto });
      if (r.events?.length) await d.repos.events.gravarComOutbox(r.events);
      const retomada = await retomarComResposta(d, { decisao: r.data.decisao, texto, respondidaPor: { id: escopo.pessoaId, nome: "A pessoa" }, executor: o.executor?.() ?? "catcher" });
      if (retomada.events?.length) await d.repos.events.gravarComOutbox(retomada.events);
    });
  }

  /**
   * XUM-51 (P2): a árvore desta leitura, inteira em partes ou só o que mudou desde a anterior. A identidade junta turno,
   * geração e aba da sessão, a geração do documento no motor, a URL e as opções: qualquer diferença entrega a árvore
   * inteira. A árvore guardada já está redigida (campo protegido nunca vira texto aqui).
   */
  function entregarArvore(c: Contexto, l: SnapshotNavegador, args: Record<string, unknown>): Record<string, unknown> {
    const arvore = redigirArvore(l.arvore);
    const tamanho = tamanhoDaPagina(c.plano.orcamento?.resultadoChars);
    const opcoes = `${args.so_interativos !== false ? "interativos" : "tudo"}|${typeof args.dentro === "string" ? args.dentro : ""}`;
    const identidade = [c.plano.turnoId, c.est.sessao.geracao, c.est.sessao.abaId ?? "", l.navigationGeneration, l.url, opcoes].join("\n");
    const anterior = c.est.leitura;
    const entrega = entregaDaLeitura({
      base: anterior ? { snapshotId: anterior.snapshotId, identidade: anterior.identidade, arvore: anterior.arvore, inteiraEntregue: anterior.entregues.size >= anterior.paginas.length } : null,
      // XUM-72 (CI da XUM-69): janela do site aberta agora ou na leitura de base muda o que o bot pode fazer na página
      // mesmo com a árvore igual; a leitura vem inteira, com as referências, em vez de "nada mudou".
      identidade, arvore, completa: args.completa === true || l.dialogos.length > 0 || anterior?.comDialogo === true, tamanhoPagina: tamanho,
    });
    const paginas = entrega.tipo === "completa" ? entrega.paginas : paginarArvore(arvore, tamanho);
    // No diff, quem lê já tem a árvore inteira (a base + o que mudou): todas as partes contam como entregues. Num script
    // nada conta: vários passos somados passam do teto do turno, o proxy corta o lote e o bot pode não ter visto a árvore.
    const entregues = new Set(c.emScript ? [] : entrega.tipo === "completa" ? [1] : paginas.map((_, i) => i + 1));
    c.est.leitura = { snapshotId: l.snapshotId, navigationGeneration: l.navigationGeneration, url: l.url, identidade, geracao: c.est.sessao.geracao, refs: c.est.sessao.refs, arvore, paginas, entregues, acaoDepois: false, saidas: c.est.saidasDoBot, comDialogo: l.dialogos.length > 0 };
    if (entrega.tipo === "incremental") {
      return {
        incremental: { base: entrega.base, mudancas: entrega.mudancas, aviso: entrega.mudancas === 0
          ? `Nada mudou na árvore desde a leitura ${entrega.base}: as referências são as mesmas. completa=true traz a árvore inteira.`
          : `Só o que mudou desde a leitura ${entrega.base} (diff unificado: "-" saiu, "+" entrou; números de linha da árvore inteira). As referências desta leitura valem; completa=true traz a árvore inteira.` },
        ...(entrega.mudancas > 0 ? { alteracoes: entrega.diff } : {}),
      };
    }
    return { arvore: paginas[0], ...(paginas.length > 1 ? { pagina: parteInfo(l.snapshotId, 1, paginas.length) } : {}) };
  }

  function parteInfo(snapshotId: string, atual: number, total: number): Record<string, unknown> {
    if (atual >= total) return { atual, total, aviso: "Esta é a última parte desta leitura." };
    return { atual, total, proximo_cursor: cursorDe(snapshotId, atual + 1), aviso: `A árvore continua: navegador_ler com cursor=proximo_cursor traz a parte ${atual + 1} desta mesma leitura, sem ler a página de novo.` };
  }

  /** XUM-51 (P2): uma parte da última leitura, só enquanto a geração, as referências e a página dela continuam valendo. */
  function parteDaLeitura(c: Contexto, bruto: unknown): Saida {
    const cursor = lerCursor(bruto);
    if (!cursor) return { conteudo: { erro: "cursor_invalido", instrucao: "Use o proximo_cursor exatamente como veio na leitura, ou leia de novo (navegador_ler, sem cursor)." }, isError: true };
    const l = c.est.leitura;
    const vencido = (motivo: string): Saida => ({ conteudo: { erro: "cursor_vencido", instrucao: `${motivo} Leia de novo (navegador_ler, sem cursor) e use as referências da leitura nova.` }, isError: true });
    if (!l || l.snapshotId !== cursor.snapshotId) return vencido("Esta não é mais a última leitura desta página.");
    if (l.refs === null || c.est.sessao.refs !== l.refs || c.est.sessao.geracao !== l.geracao) return vencido("A página mudou (navegou, trocou de aba ou de tamanho) depois desta leitura.");
    if (l.acaoDepois) return vencido("Houve uma ação na página depois desta leitura, e o resto dela pode não ser mais a página de agora.");
    if (c.est.saidasDoBot !== l.saidas) return vencido("O navegador passou pela pessoa depois desta leitura, e o resto dela pode não ser mais a página de agora.");
    if (cursor.pagina > l.paginas.length) return { conteudo: { erro: "cursor_invalido", instrucao: `Esta leitura tem ${l.paginas.length} parte(s).` }, isError: true };
    if (!c.emScript) l.entregues.add(cursor.pagina);
    return { conteudo: { snapshotId: l.snapshotId, navigationGeneration: l.navigationGeneration, url: l.url || c.est.sessao.url, arvore: l.paginas[cursor.pagina - 1], pagina: parteInfo(l.snapshotId, cursor.pagina, l.paginas.length) } };
  }

  /** O efeito de uma ferramenta já aprovada (ou que não pede): fala com o motor e devolve o que o bot lê. */
  async function efeito(c: Contexto, ferramenta: NomeFerramentaNavegador, args: Record<string, unknown>): Promise<Saida> {
    const s = sessao(c.plano.agenteId, c.plano.pastaDoBot);
    const m = c.motor;
    const alvo = typeof args.alvo === "string" ? args.alvo : "";
    let seletorArquivoNaoInterceptado = false;
    /** XUM-64: como a página ficou depois da ação (o motor espera ela assentar); vazio = sem medida (app antigo). */
    let assentou: Assentamento | void = undefined;
    for (const chave of ["alvo", "de", "para"]) conferirRef(c.est, args[chave]);
    // O target precisa estar na aba real antes da trava: reconciliar só dentro de `ver` permitiria que a checagem lesse
    // about:blank e, logo depois, o print mudasse para a aba que ainda contém senha/cookie visível.
    const bloqueio = await bloqueioDoNucleo(c, ferramenta);
    if (bloqueio) return bloqueio;
    if (c.est.abaTravada && !REABREM_A_ABA.has(ferramenta)) return { conteudo: { erro: "aba_travou", estado: "aba_travou", url_anterior: c.est.abaTravada, instrucao: `${ABA_TRAVOU_INSTRUCAO} Nada foi executado agora.` }, isError: true };
    const reconciliada = LEEM_A_PAGINA.has(ferramenta) ? (c.reconciliada ?? await reconciliarAbaAtiva(c.est, m, c.plano.pastaDoBot)) : null;
    c.reconciliada = undefined;
    const segredo = await bloqueioDoNucleo(c, ferramenta, true);
    if (segredo) return segredo;
    // XUM-51 (P2): depois de uma ação, as partes que faltam da leitura anterior podem não ser mais a página de agora.
    if (c.est.leitura && !SO_LEITURA.has(ferramenta)) c.est.leitura.acaoDepois = true;
    switch (ferramenta) {
      case "navegador_abrir": {
        const url = String(args.url);
        // QA do Windows (2026-11-25): "htps//g1 globo com" levava a mesma recusa do localhost e o bot explicava rede interna.
        if (enderecoMalformado(url)) return { conteudo: { erro: "endereco_malformado", instrucao: "Isto não é um endereço válido. Corrija para a forma https://site.com.br (com https:// e pontos, sem espaços) se a intenção for clara; senão, pergunte à pessoa." }, isError: true };
        if (!enderecoPermitido(url)) return { conteudo: { erro: "endereco_recusado", instrucao: "Só endereços http(s) da internet abrem no navegador do bot (nada de localhost, rede interna ou file:)." }, isError: true };
        // XUM-69 (medido no Chromium real): navegar na aba cujo processo caiu falha no daemon ("no response came back"); a
        // aba nova sobe na hora. Com a aba marcada como travada, o endereço abre numa aba nova e a travada é fechada.
        const travada = c.est.abaTravada ? c.est.sessao.abaId : null;
        const novaAba = args.nova_aba === true || travada !== null;
        // XUM-65: a aba que o bot pede não é janela do site (sem aviso de popup).
        const r = await abrindoPeloNod(c.est, async () => {
          const aberta = travada ? await reabrirDepoisDaAbaTravada(c, url) : await m.abrir(s, url, novaAba);
          if (travada) await m.abaFechar({ ...s, prazoEm: agora() + PRAZO_CAIXA_MS }, travada).catch(() => undefined);
          // NOD-507: na aba nova, o stream vai junto (o `abaNova` do motor já fazia isto; o abrir com nova_aba, não).
          if (novaAba) await focarAbaAtiva(c.est, m);
          return aberta;
        });
        c.est.sessao.confirmarUrl(r.url);
        notarUrl(c.est, r.url);
        // 2026-11-22 (teste do dono, IMDb): o firewall passa por uma página de conferência que se recarrega sozinha; o
        // abrir voltava sem título e a leitura seguinte vinha vazia ("0 elementos"). XUM-64: o motor já esperou a página
        // assentar (DOM e requisições quietos) e leu o título depois; as voltas fixas abaixo ficam só para o app antigo.
        let titulo = r.titulo;
        for (let i = 0; !titulo && !r.assentamento && i < 5; i++) {
          await new Promise((ok) => setTimeout(ok, msCarregar));
          const t = await m.avaliar(s, "document.readyState === 'complete' ? document.title : ''").catch(() => null);
          if (typeof t === "string" && t.trim()) titulo = t.trim();
        }
        const abas = await m.abas(s);
        const ativaEncontrada = abas.find((a) => a.ativa) ?? null;
        const ativa = ativaEncontrada && r.targetId ? { ...ativaEncontrada, targetId: r.targetId } : ativaEncontrada;
        c.est.sessao.confirmar(ativa, r.url);
        await abrindoPeloNod(c.est, async () => { aplicarAbas(c.est, abas, true); });
        if (/^https?:/iu.test(r.url)) c.est.ultimaPagina = r.url;
        if (novaAba) renovarVista(c.est);
        // XUM-66: toda abertura diz em que perfil e onde o Chrome está; o bot nunca supõe que os logins guardados valem.
        const perfil = c.est.vista.perfil ?? "persistente";
        return { conteudo: { ok: true, url: r.url, titulo, perfil, onde: fraseDoPerfil(perfil, c.est.vista.lugar), ...sobreAPagina(r.assentamento, c.est.vista.googleRecusou ? GOOGLE_RECUSOU(siteLegivel(c.est.vista.googleRecusou.site) || null) : "Leia a página (navegador_ler) antes de agir.") } };
      }
      case "navegador_ler": {
        if (args.cursor !== undefined) return parteDaLeitura(c, args.cursor);
        const alvoAtual = reconciliada ?? await reconciliarAbaAtiva(c.est, m, c.plano.pastaDoBot);
        let l = await m.snapshot(s, { soInterativos: args.so_interativos !== false, ...(typeof args.dentro === "string" && args.dentro ? { dentro: args.dentro } : {}) });
        const ativaReal = alvoAtual.abas.find((a) => a.ativa && /^https?:/iu.test(a.url));
        if (l.url === "about:blank" && ativaReal) {
          await m.abaTrocar(s, ativaReal.id);
          c.est.sessao.confirmar(ativaReal, ativaReal.url);
          // XUM-53: a leitura agora leva a imagem, que a redação da árvore não cobre. A trava de cima conferiu o
          // about:blank; a aba para a qual o target acabou de ir pode ser a do segredo (OTP, cartão que o nod pôs).
          if (await segredoTrava(c)) return { conteudo: SEGREDO_NA_PAGINA, isError: true };
          l = await m.snapshot(s, { soInterativos: args.so_interativos !== false, ...(typeof args.dentro === "string" && args.dentro ? { dentro: args.dentro } : {}) });
        }
        if (l.url === "about:blank" && !ativaReal && c.est.ultimaPagina) {
          const anterior = c.est.ultimaPagina;
          c.est.ultimaPagina = null;
          c.est.seletorArquivo = null;
          // As janelas do site (XUM-65) morreram com o Chrome: a aba em branco do Chrome que voltou não é popup de ninguém.
          c.est.janelas = registroVazio();
          c.est.janelaPendente = null;
          c.est.avisoJanela = null;
          if (c.est.vista.aviso?.tipo === "janela_nova") mudar(c.est, { aviso: null });
          return { conteudo: { estado: "navegador_reiniciou", url: l.url, url_anterior: anterior, referencias: 0, dialogos: [], instrucao: `O navegador do bot fechou sozinho (travou ou reiniciou) e voltou sem as abas: a página em que você estava (${anterior}) não está mais aberta. Nada foi repetido por conta própria. Abra o endereço de novo com navegador_abrir e confira se a última ação aconteceu antes de repeti-la; um login que só valia na aba pode ter de ser refeito.` }, isError: true };
        }
        c.est.sessao.registrarLeitura(l.url, l.refs);
        // XUM-89: o daemon tem a leitura desta conversa agora; a ref dela vale como está.
        c.est.refsDoDaemon = c.est.sessao.dono ? chaveDoDono(c.est.sessao.dono) : null;
        c.est.traducaoRefs = null;
        c.est.opcoesDaLeitura = { soInterativos: args.so_interativos !== false, ...(typeof args.dentro === "string" && args.dentro ? { dentro: args.dentro } : {}) };
        if (l.url) notarUrl(c.est, l.url);
        if (/^https?:/iu.test(l.url)) c.est.ultimaPagina = l.url;
        const referencias = Object.keys(l.refs).length;
        // XUM-82: em branco (about:blank) e sem elementos, o bot tentou um seletor de texto às cegas antes de reconhecer a
        // aba vazia. A instrução diz o que é e o que fazer, sem clique.
        const emBranco = referencias === 0 && (l.url || c.est.sessao.url) === "about:blank";
        const vazia = emBranco
          ? { instrucao: "A aba está em branco (about:blank): é uma janela que ainda carrega ou que perdeu a página. Não clique nem use seletor: chame navegador_esperar sem argumentos e leia de novo; se continuar em branco, veja as abas (navegador_abas) e volte à aba do site." }
          : referencias === 0 ? { instrucao: "Nenhum elemento lido: a página pode estar carregando. Chame navegador_esperar sem argumentos (espera a página assentar) e leia de novo; para o texto da página, leia com so_interativos=false." } : {};
        const recusa = c.est.vista.googleRecusou ? { instrucao: GOOGLE_RECUSOU(siteLegivel(c.est.vista.googleRecusou.site) || null) } : {};
        // XUM-60: a janela do site (alert, confirm, prompt, Basic Auth) é estado tipado da aba, não só texto da árvore.
        // XUM-74: com o detalhe (qual janela) e o caminho de saída (navegador_dialogo, ou a pessoa no Basic Auth).
        const doMotor = classificarDesafio({ dialogos: l.dialogos });
        const dialogo = doMotor ? { desafio: doMotor } : {};
        return { conteudo: { snapshotId: l.snapshotId, navigationGeneration: l.navigationGeneration, url: l.url || c.est.sessao.url, viewport: l.viewport, dialogos: l.dialogos, ...dialogo, referencias, ...entregarArvore(c, l, args), ...vazia, ...recusa }, imagem: l.jpeg };
      }
      case "navegador_clicar": {
        const travou = c.sondado ? null : await sondarClique(c);
        c.sondado = undefined;
        if (travou) return travou;
        assentou = await m.clicar(s, alvo, args.duplo === true);
        let janela: DialogoNavegador | null = null;
        const chooser = await m.avaliar(s, JS_LER_FILE_CHOOSER).catch((e: unknown) => { janela = janelaDaFalha(e); return null; }) as { alvo?: unknown } | null;
        // O clique abriu um confirm/prompt: o bot sabe na hora qual, e a fila não fica presa esperando o prazo.
        if (janela) { c.est.seletorArquivo = null; return { conteudo: respostaDaJanela(janela, { ok: true, url: c.est.sessao.url }) }; }
        if (chooser && typeof chooser.alvo === "string") {
          c.est.seletorArquivo = { url: c.est.sessao.url, geracao: c.est.sessao.geracao, alvo: chooser.alvo, em: agora() };
          return { conteudo: { ok: true, seletor_arquivo: { estado: "interceptado", alvo: chooser.alvo }, instrucao: "O seletor de arquivo abriu e foi interceptado. Chame navegador_enviar_arquivo; o alvo pode ser omitido." } };
        }
        // Um clique novo invalida o chooser anterior na mesma página. Sem isto, o envio seguinte poderia usar um input
        // velho, embora o clique atual não tenha aberto seletor nenhum.
        c.est.seletorArquivo = null;
        seletorArquivoNaoInterceptado = true;
        break;
      }
      case "navegador_preencher":
      case "navegador_digitar": {
        if (alvoSecreto(c.est, alvo)) return { conteudo: { erro: "campo_protegido", instrucao: "Este campo é de senha, código ou cartão: você nunca o preenche. Use navegador_entrar (login) ou navegador_pedir_ajuda (código, cartão)." }, isError: true };
        if (ferramenta === "navegador_preencher") assentou = await m.preencher(s, alvo, String(args.texto ?? ""));
        else assentou = await m.digitar(s, alvo, String(args.texto ?? ""));
        c.est.ultimoTexto = { url: c.est.sessao.url, texto: String(args.texto ?? "") };
        break;
      }
      case "navegador_tecla": assentou = await m.tecla(s, String(args.tecla)); break;
      case "navegador_rolar": assentou = await m.rolar(s, { ...(typeof args.direcao === "string" ? { direcao: args.direcao as "cima" } : {}), ...(typeof args.pixels === "number" ? { pixels: args.pixels } : {}), ...(alvo ? { alvo } : {}) }); break;
      case "navegador_esperar": assentou = await reconciliarAbaAtiva(c.est, m, c.plano.pastaDoBot).then(() => m.esperar(s, { ...(alvo ? { alvo } : {}), ...(typeof args.texto === "string" ? { texto: args.texto } : {}), ...(typeof args.ms === "number" ? { ms: args.ms } : {}) })); break;
      case "navegador_ver": {
        const p = await m.print(s, { paginaInteira: args.pagina_inteira === true });
        return { conteudo: { ok: true, url: c.est.sessao.url }, imagem: p.jpeg };
      }
      case "navegador_texto": {
        const t = await m.texto(s, alvo || undefined);
        return { conteudo: { url: c.est.sessao.url, texto: t.slice(0, TEXTO_MAX), ...(t.length > TEXTO_MAX ? { cortado: true } : {}) } };
      }
      case "navegador_obter":
        // O valor de um campo protegido nunca volta ao modelo (L3), nem pelo atributo nem pelo HTML.
        if (args.o_que !== "url" && args.o_que !== "titulo" && args.o_que !== "quantos" && args.o_que !== "caixa" && alvoSecreto(c.est, alvo)) return { conteudo: { erro: "campo_protegido", instrucao: "Este campo é de senha, código ou cartão: o valor dele não volta para você." }, isError: true };
        return { conteudo: { o_que: args.o_que, valor: await m.obter(s, args.o_que as "url", alvo || undefined, typeof args.nome === "string" ? args.nome : undefined) } };
      case "navegador_estilos": return { conteudo: { estilos: await m.estilos(s, alvo) } };
      case "navegador_selecionar": assentou = await m.selecionar(s, alvo, (args.opcoes as string[]) ?? []); break;
      case "navegador_marcar": assentou = await m.marcar(s, alvo, args.marcado === true); break;
      case "navegador_passar_mouse": assentou = await m.passarMouse(s, alvo); break;
      case "navegador_arrastar": assentou = await m.arrastar(s, String(args.de), String(args.para)); break;
      case "navegador_pixel": assentou = await m.mouse(s, { acao: args.acao as "clicar", x: Number(args.x), y: Number(args.y), ...(typeof args.delta === "number" ? { delta: args.delta } : {}) }); break;
      case "navegador_historico": assentou = await m.historico(s, args.acao as "voltar"); break;
      case "navegador_abas": {
        const abas = (await reconciliarAbaAtiva(c.est, m, c.plano.pastaDoBot)).abas;
        const n = typeof args.aba === "number" ? abas[args.aba - 1] : undefined;
        if ((args.acao === "trocar" || (args.acao === "fechar" && args.aba !== undefined)) && !n) return { conteudo: { erro: "aba_inexistente", abas: abas.map((a, i) => ({ aba: i + 1, titulo: a.titulo, url: a.url, ativa: a.ativa })), instrucao: "Use o número de uma aba desta lista." }, isError: true };
        if (args.acao === "nova") {
          const url = typeof args.url === "string" && args.url ? args.url : undefined;
          if (url && !enderecoPermitido(url)) return { conteudo: { erro: "endereco_recusado", instrucao: "Só endereços http(s) da internet abrem no navegador do bot." }, isError: true };
          await abrindoPeloNod(c.est, async () => { await m.abaNova(s, url); await focarAbaAtiva(c.est, m); });
        } else if (args.acao === "trocar" && n) {
          await m.abaTrocar(s, n.id);
          // XUM-65: a troca pedida vale mais que a volta pendente à aba de origem.
          c.est.janelas = voltaFeita(c.est.janelas);
        } else if (args.acao === "fechar") {
          // XUM-89: a última aba desta conversa não fecha com outra conversa no mesmo Chrome (o Chrome ativaria a dela).
          if (c.est.sessao.contextos() > 1 && abas.length <= 1) return { conteudo: ULTIMA_ABA, isError: true };
          await m.abaFechar(s, n?.id);
        }
        // NOD-507: o app do Mac de antes de 25/11 não seleciona de novo a aba depois de abrir ou fechar; o portão garante.
        if (args.acao === "fechar") await focarAbaAtiva(c.est, m);
        await reconciliarAbaAtiva(c.est, m, c.plano.pastaDoBot);
        if (args.acao === "nova" || args.acao === "trocar" || args.acao === "fechar") renovarVista(c.est);
        const doBot = abasDoBot(c.est);
        const numeroDe = (id: string | null) => { const i = id === null ? -1 : doBot.findIndex((a) => a.id === id); return i < 0 ? null : i + 1; };
        return { conteudo: { abas: doBot.map((a, i) => {
          // XUM-65: a janela do site (popup, OAuth) aparece como tal, com a aba que a abriu.
          const j = ehJanelaDoSite(c.est.janelas, a.id) ? c.est.janelas.janelas.get(a.id) : undefined;
          return { aba: i + 1, titulo: a.titulo, url: a.url, ativa: a.ativa, ...(j ? { janela_do_site: true, aberta_por: numeroDe(j.abertaPor) } : {}) };
        }) } };
      }
      case "navegador_quadro": await m.quadro(s, args.principal === true || !alvo ? null : alvo); break;
      // XUM-72: responder a janela do site muda o que a página aceita; a leitura seguinte vem inteira, não como diff.
      case "navegador_dialogo": c.est.leitura = null; assentou = await m.dialogo(s, args.aceitar === true, typeof args.texto === "string" ? args.texto : undefined); break;
      case "navegador_baixar": {
        const r = await m.baixar(s, alvo, typeof args.nome === "string" && args.nome ? args.nome : `download-${agora()}`);
        return { conteudo: arquivoGuardado(c, r) };
      }
      case "navegador_enviar_arquivo": {
        // XUM-58: o seletor interceptado vale uma vez, nesta URL e geração da sessão (ADR-202) e dentro do prazo; o alvo
        // explícito dispensa o seletor.
        const seletor = c.est.seletorArquivo;
        c.est.seletorArquivo = null;
        const destino = alvo || (seletorVale(seletor, c.est.sessao, agora()) ? seletor.alvo : null);
        if (!destino) return { conteudo: { erro: "seletor_ausente", instrucao: "O seletor de arquivo não está aberto (ou venceu: vale 2 min e um envio). Clique no botão de upload de novo ou informe o alvo do campo input[type=file]." }, isError: true };
        const itens = ((args.arquivos as string[]) ?? []).map((x) => x.trim());
        // XUM-58: um id só vale se é um recurso deste bot, dentro da validade. O que não é id segue como nome ou caminho
        // na pasta do bot, conferido pelo motor.
        for (const item of itens) {
          if (!ehIdDeRecurso(item)) continue;
          const reg = c.est.recursos.get(item);
          if (!reg || !recursoVale(reg.recurso, agora())) return { conteudo: { erro: "arquivo_desconhecido", instrucao: "Esse id não é de um arquivo deste navegador (ou já venceu: os downloads valem 24 h). Baixe de novo ou use um arquivo da sua pasta." }, isError: true };
          if (reg.lugar !== chaveDoLugar(m.lugar)) return { conteudo: { erro: "arquivo_noutro_lugar", instrucao: "Esse arquivo foi baixado quando o navegador rodava em outro lugar. Baixe de novo aqui." }, isError: true };
        }
        const enviados = await m.enviarArquivo(s, destino, itens);
        if (Array.isArray(enviados)) return { conteudo: { ok: true, enviados: enviados.map((e) => ({ nome: e.nome, bytes: e.bytes, sha256: e.sha256 })), instrucao: "Os arquivos estão no campo do site. Confira na página (navegador_ler) e conclua o envio do formulário." } };
        break;
      }
      case "navegador_pdf": {
        const r = await m.pdf(s, typeof args.nome === "string" && args.nome ? args.nome : `pagina-${agora()}`);
        return { conteudo: arquivoGuardado(c, r) };
      }
      case "navegador_procurar": assentou = await m.procurar(s, { por: args.por as "texto", valor: String(args.valor), acao: args.acao as "clicar", ...(typeof args.texto === "string" ? { texto: args.texto } : {}), ...(typeof args.nome === "string" ? { nome: args.nome } : {}) }); break;
      case "navegador_avaliar": {
        const expressao = String(args.expressao);
        if (EVAL_PROIBIDO.test(expressao)) return { conteudo: { erro: "expressao_recusada", instrucao: "navegador_avaliar não lê cookies, armazenamento nem campos protegidos, e não manda nada para fora da página. Use navegador_texto ou navegador_obter." }, isError: true };
        // XUM-57: só leitura. Clicar, enviar, navegar ou chamar função do site tem ferramenta própria, com aprovação.
        const v = scriptSoLeitura(expressao);
        if (!v.ok) return { conteudo: { erro: "expressao_recusada", motivo: v.motivo, trecho: v.trecho, instrucao: INSTRUCAO_SO_LEITURA }, isError: true };
        const r = JSON.stringify(await m.avaliar(s, expressao)) ?? "undefined";
        return { conteudo: { resultado: r.slice(0, AVALIAR_MAX), ...(r.length > AVALIAR_MAX ? { cortado: true } : {}) } };
      }
      default:
        throw new FalhaNavegador("acao_falhou", `ferramenta ${ferramenta} não roda aqui`);
    }
    if (NAVEGAM.has(ferramenta)) {
      c.est.sessao.invalidar();
      await atualizarAbas(c);
    } else {
      // XUM-65: o clique, a tecla ou o pixel pode ter aberto (ou fechado) a janela do site: o alvo vai para ela.
      if (PODEM_ABRIR_JANELA.has(ferramenta)) await conferirJanelaNova(c);
      // Clicar ou apertar uma tecla pode navegar: a URL de agora diz se as referências ainda valem.
      const url = await m.url(s).catch(() => c.est.sessao.url);
      if (c.est.sessao.confirmarUrl(url)) notarUrl(c.est, url);
    }
    if (c.est.vista.googleRecusou) return { conteudo: { ok: true, url: c.est.sessao.url, ...sobreAPagina(assentou, GOOGLE_RECUSOU(siteLegivel(c.est.vista.googleRecusou.site) || null)) } };
    if (seletorArquivoNaoInterceptado) return { conteudo: { ok: true, url: c.est.sessao.url, seletor_arquivo: { estado: "nao_interceptado" }, ...sobreAPagina(assentou, `${c.est.sessao.refs ? "" : "A página mudou: leia de novo antes do próximo passo. "}Se este era um botão de upload, o seletor não foi interceptado. Leia a página e informe o alvo do campo input[type=file] ao chamar navegador_enviar_arquivo.`) } };
    return { conteudo: { ok: true, url: c.est.sessao.url, ...sobreAPagina(assentou, c.est.sessao.refs ? null : "A página mudou: leia de novo (navegador_ler) antes do próximo passo.") } };
  }

  /**
   * XUM-58: o download (ou PDF) vira um recurso do bot: entra no estado (a ACL), o aviso "Download" da vista ganha o botão
   * Baixar (a rota autenticada pelo id) e o bot recebe o id, nunca um caminho. O app antigo da máquina não manda o recurso:
   * fica a frase de antes.
   */
  function arquivoGuardado(c: Contexto, r: { nome: string; bytes: number; recurso?: RecursoArquivoNavegador }): Record<string, unknown> {
    if (!r.recurso) return { ok: true, arquivo: r.nome, bytes: r.bytes, instrucao: ARQUIVO_SO_NO_NAVEGADOR };
    const rec = r.recurso;
    c.est.recursos.set(rec.id, { recurso: rec, lugar: chaveDoLugar(c.motor.lugar), onde: c.motor.lugar });
    for (const [id, reg] of c.est.recursos) if (!recursoVale(reg.recurso, agora())) c.est.recursos.delete(id);
    while (c.est.recursos.size > RECURSOS_NA_MEMORIA) c.est.recursos.delete(c.est.recursos.keys().next().value as string);
    mudar(c.est, { aviso: { tipo: "download", texto: `${rec.nome} · ${tamanhoLegivel(rec.bytes)}`, acao: "Baixar", em: agora(), arquivo: { id: rec.id, nome: rec.nome, mime: rec.mime, bytes: rec.bytes, expiraEm: rec.expiraEm } } });
    return { ok: true, arquivo: { id: rec.id, nome: rec.nome, mime: rec.mime, bytes: rec.bytes, sha256: rec.sha256, expira_em: new Date(rec.expiraEm).toISOString() }, instrucao: ARQUIVO_COMO_RECURSO };
  }

  /** A3: o destino que o bot disse aparece na página (texto do corpo ou título da aba)? */
  async function destinoVisto(c: Contexto, para: string): Promise<string | null> {
    const s = sessao(c.plano.agenteId);
    const [texto, titulo] = await Promise.all([c.motor.texto(s).catch(() => ""), c.motor.obter(s, "titulo").catch(() => "")]);
    return destinoNaPagina(para, texto.slice(0, TEXTO_MAX), typeof titulo === "string" ? titulo : "");
  }

  /** A1: a caixa do botão na página, para a web desenhar o realce azul fora da imagem (só com ref da leitura). */
  /**
   * XUM-69: antes do clique, o interceptador do seletor de arquivo roda com prazo curto, e é a sonda de que a página vive.
   * Página que não roda nem isto (o processo dela caiu) não recebe o clique nem mais nada: cada comando a mais numa aba
   * morta prende o daemon do agent-browser ~30 s (medido), e reabrir depois esperaria todos. Antes o clique esperava 30 s,
   * voltava como efeito desconhecido e a leitura seguinte esperava mais 30 s. null = segue o clique.
   */
  async function sondarClique(c: Contexto): Promise<Saida | null> {
    const s = sessao(c.plano.agenteId, c.plano.pastaDoBot);
    const sonda = await c.motor.avaliar({ ...s, prazoEm: agora() + PRAZO_SONDA_CLIQUE_MS }, JS_INTERCEPTAR_FILE_CHOOSER).then(() => null, (e: unknown) => e);
    if (janelaDaFalha(sonda)) throw sonda;
    // Revisão: o prazo que venceu na fila (outra operação da sessão) ou na ponte (a máquina não levou o comando) não tocou
    // a página; marcar a aba como travada aí mandaria o bot reabrir uma página viva e perder o que estava nela. Segue o
    // clique, como antes do XUM-69 quando o interceptador falhava.
    if (naoChegouAPagina(sonda)) return null;
    if (!ehFalhaNavegador(sonda) || !(abaTravou(sonda) || sonda.motivo === "tempo_esgotado" || sonda.motivo === "efeito_desconhecido")) return null;
    c.est.abaTravada = c.est.sessao.url || "about:blank";
    return { conteudo: { erro: "aba_travou", estado: "aba_travou", clicou: false, instrucao: `${ABA_TRAVOU_INSTRUCAO} O clique não foi feito.` }, isError: true };
  }

  /**
   * XUM-69 (medido no Chromium real com o agent-browser 0.43): cada comando que chegou a uma aba morta prende o daemon
   * ~30 s, e o CLI desiste antes ("no response came back; it may or may not have run"). O comando desistido ainda roda
   * depois: repetir às cegas abriria abas duplicadas. Então, a cada falha dessas, a aba nova que já tenha aparecido é
   * adotada; só sem ela tenta de novo (até 3 vezes, com a fila do daemon esvaziando no meio).
   */
  async function reabrirDepoisDaAbaTravada(c: Contexto, url: string): Promise<{ url: string; titulo: string; targetId?: string; assentamento?: Assentamento }> {
    const s = sessao(c.plano.agenteId, c.plano.pastaDoBot);
    const conhecidas = new Set(c.est.vista.abas.map((a) => a.id));
    let ultima: unknown = null;
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        return await c.motor.abrir(s, url, true);
      } catch (e) {
        if (!ehFalhaNavegador(e) || !(e.motivo === "tempo_esgotado" || e.motivo === "efeito_desconhecido" || /no response came back|temporarily unavailable/iu.test(e.detalhe))) throw e;
        ultima = e;
      }
      const abas = await c.motor.abas(s).catch(() => null);
      const nova = abas?.find((a) => !conhecidas.has(a.id) && /^https?:/iu.test(a.url));
      if (nova) {
        await c.motor.abaTrocar(s, nova.id);
        return { url: nova.url, titulo: nova.titulo, ...(nova.targetId ? { targetId: nova.targetId } : {}) };
      }
    }
    throw ultima;
  }

  async function caixaDoAlvo(c: Contexto, alvo: unknown): Promise<CaixaNavegador | null> {
    if (typeof alvo !== "string" || !ehRef(alvo)) return null;
    // XUM-69: a caixa só desenha o destaque na vista; numa página que não responde (o processo dela caiu) ela não segura
    // a ação 30 s (medido no Chromium real), desiste em PRAZO_CAIXA_MS e o efeito diz o estado.
    const b = obj(await c.motor.obter({ ...sessao(c.plano.agenteId), prazoEm: agora() + PRAZO_CAIXA_MS }, "caixa", alvo).catch(() => null));
    const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    const [x, y, w, h] = [n(b.x), n(b.y), n(b.w), n(b.h)];
    return x !== null && y !== null && w !== null && h !== null && w > 0 && h > 0 ? { x, y, w, h } : null;
  }

  /** A vista acompanha o passo: a frase da linha de atividade e "ao vivo"; a falha deixa a vista viva. */
  async function comPasso<T>(c: Contexto, ferramenta: string, alvo: AlvoResolvido | null, fn: () => Promise<T>, caixa: CaixaNavegador | null = null): Promise<T> {
    const passo: PassoNavegador = { tipo: tipoDoPasso(ferramenta), frase: fraseDoPasso(ferramenta, alvo?.nome ?? null, hostDe(c.est.sessao.url) || null), caixa, em: agora() };
    c.est.ultimoPasso = passo;
    c.est.turnoId = c.plano.turnoId;
    lembrarTurno(c.est, c.plano.turnoId);
    // D2 C: com o alvo na tela, o cursor com o nome vai até ele e o anel verde aparece 300 ms antes do clique.
    if (caixa && passo.tipo === "clicar" && msMirar > 0) {
      mudar(c.est, { passo: { ...passo, tipo: "mirar" }, atividadeEm: agora() });
      await new Promise((ok) => setTimeout(ok, msMirar));
      passo.em = agora();
    }
    mudar(c.est, { passo, atividadeEm: agora() });
    try {
      return await fn();
    } catch (e) {
      if (ehFalhaNavegador(e) && e.motivo === "indisponivel") {
        perdeuONavegador(c.est, ferramenta, e);
        medir(c.est.vista.agenteId, { tipo: "recuperacao", acao: "chrome_caiu", abas: null });
      }
      throw e;
    } finally {
      if (c.est.vivo) mudar(c.est, { estado: "ao_vivo", passo: null, atividadeEm: agora() });
    }
  }

  /**
   * XUM-82 (medido em 2026-12-09, produção, login de site de assinatura → Google): a máquina do navegador saiu da presença no meio do
   * OAuth; o passo marcava o Chrome como morto e ESQUECIA as abas e as janelas, e a ligação seguinte abria `about:blank` por
   * cima da página que continuava viva na máquina ("Nova abertura aparece primeiro como about:blank"). Agora a queda guarda
   * as abas e as janelas (a ligação seguinte reaproveita o Chrome que sobreviveu, `ligarAgora`) e vira UM evento com o que
   * correlaciona: target, geração, aba ativa e o motivo.
   */
  function perdeuONavegador(est: Estado, ferramenta: string, e: FalhaNavegador): void {
    const abas = abasParaGuardar(est, est.vista.abas);
    if (abas.length) est.abasGuardadas = abas;
    const urlAtiva = est.sessao.url;
    log("aviso", "navegador_desconectou", {
      agente_id: est.vista.agenteId, lugar: est.vista.lugar.tipo, ferramenta, target_id: est.sessao.targetId, aba: est.sessao.abaId,
      geracao: est.sessao.geracao, aba_ativa_host: abaParaLog(urlAtiva),
      abas: est.vista.abas.length, janelas: est.janelas.janelas.size, motivo: motivoDaQueda(e.detalhe),
    });
    est.vivo = false;
    mudar(est, { estado: "erro", erro: { causa: e.detalhe, em: agora() } });
  }

  /**
   * XUM-82: a primeira ferramenta depois de uma queda. Com o Chrome da máquina vivo (alguma aba http), segue nele, com as
   * janelas do site lembradas. Com ele morto (só about:blank), reabre as abas guardadas na queda (sem as do OAuth, que
   * carregam code/state), em vez de deixar o bot num Chrome em branco. `vaiAbrir`: o próprio bot vai abrir uma página.
   */
  async function retomarDaQueda(est: Estado, motor: MotorNavegador, vaiAbrir: boolean): Promise<void> {
    const s = sessao(est.vista.agenteId);
    const guardadas = est.abasGuardadas;
    est.abasGuardadas = [];
    const abas = await motor.abas(s).catch(() => null);
    const vivo = abas !== null && abas.some((a) => /^https?:/iu.test(a.url));
    if (!vivo) esquecerJanelas(est);
    if (!vivo && !vaiAbrir && guardadas.length) {
      const [primeira, ...outras] = guardadas;
      await motor.abrir(s, primeira!);
      for (const url of outras) await motor.abaNova(s, url);
    }
    est.sessao.invalidar();
    await reconciliarAbaAtiva(est, motor);
    log("info", "navegador_retomado_da_queda", { agente_id: est.vista.agenteId, lugar: est.vista.lugar.tipo, chrome_vivo: vivo, reabertas: vivo || vaiAbrir ? 0 : guardadas.length });
  }

  /** XUM-82: o mesmo botão (papel e nome da leitura) ou o mesmo seletor; null sem alvo. */
  function chaveDoAlvo(est: Estado, alvo: unknown): string | null {
    if (typeof alvo !== "string" || !alvo.trim()) return null;
    if (!ehRef(alvo)) return `css|${alvo.trim()}`;
    const r = est.sessao.refs?.[ref(alvo)];
    return r ? `${r.papel}|${r.nome}` : `ref|${ref(alvo)}`;
  }
  /** XUM-82: o alvo já falhou duas vezes seguidas nesta página, neste turno. */
  function alvoJaFalhou(est: Estado, alvo: unknown, turnoId: string): boolean {
    const chave = chaveDoAlvo(est, alvo);
    const f = est.falhaDoAlvo;
    return chave !== null && f !== null && f.turnoId === turnoId && f.url === est.sessao.url && f.chave === chave && f.vezes >= 2;
  }
  /** XUM-82: conta a falha "alvo inválido" do alvo; devolve quantas seguidas nesta página, neste turno. */
  function contarFalhaDoAlvo(est: Estado, alvo: unknown, turnoId: string): number {
    const chave = chaveDoAlvo(est, alvo);
    if (chave === null) return 0;
    const f = est.falhaDoAlvo;
    est.falhaDoAlvo = f && f.turnoId === turnoId && f.url === est.sessao.url && f.chave === chave ? { ...f, vezes: f.vezes + 1 } : { url: est.sessao.url, chave, vezes: 1, turnoId };
    return est.falhaDoAlvo.vezes;
  }

  type Desfecho = { saida: Saida } | { aguardar: string } | { recusa: Record<string, unknown> };

  /** O portão de UMA ação: alvo resolvido → classe → modo → efeito, pedido de aprovação ou "a pessoa faz". */
  async function passo(c: Contexto, ferramenta: NomeFerramentaNavegador, args: Record<string, unknown>): Promise<Desfecho> {
    const bloqueio = await bloqueioDoNucleo(c, ferramenta);
    if (bloqueio) return { saida: bloqueio };
    // QA XUM-65 (2026-12-08, Chromium real): o site fechou o popup depois de o bot ler, sem stream nem clique dele. O target
    // ainda era o do popup e a ação ia para o agent-browser, que achou a referência velha por papel e nome na aba que sobrou:
    // o "Continuar" do popup apertou o "Continuar" da loja. Com janela do site aberta, o passo confere as abas antes; se o
    // alvo mudou de aba por causa dela, a ação não roda (como `aba_mudou` na ação aprovada) e o bot fica sabendo.
    const comJanela = temJanelaDoSite(c.est.janelas);
    const abaAntes = c.est.sessao.abaId;
    if (ferramenta !== "navegador_abrir" && ferramenta !== "navegador_abas" && (c.est.sessao.targetId === null || comJanela)) c.reconciliada = await reconciliarAbaAtiva(c.est, c.motor, c.plano.pastaDoBot);
    if (comJanela && abaAntes !== null && c.est.sessao.abaId !== abaAntes && !SO_LEITURA.has(ferramenta) && ferramenta !== "navegador_abrir" && ferramenta !== "navegador_abas") {
      return { recusa: contarJanela(c.est, { erro: "aba_mudou", instrucao: "Esta ação não foi executada: a aba mudou antes dela. Se ainda fizer sentido, faça de novo depois de ler a página." }) };
    }
    for (const chave of ["alvo", "de", "para"]) conferirRef(c.est, args[chave]);
    const alvo = await resolverAlvo(c, ferramenta, args);
    const classe = classificarAcao({ ferramenta, alvo, ...(typeof args.tecla === "string" ? { tecla: args.tecla } : {}) });
    const host = hostDe(c.est.sessao.url);
    // A3: o destino do envio só vale se aparece na página (texto ou título da aba); o que o bot diz sozinho não libera.
    const destino = classe === "enviar" && typeof args.para === "string" ? await destinoVisto(c, args.para) : null;
    // definido em 2026-11-20 (ADR-115 fica de fora): o revisor do Automático roda sobre itens de conector, em três fases com
    // a fila do executor e o assentamento (`revisar-acao.ts`); o clique do navegador não é item de conector e o efeito
    // roda no portão. Ligar os dois pede um item de revisão próprio do navegador — trabalho de outra etapa. Até lá, no
    // automático o envio para destino novo passa como sem revisor (o manual pede; o liberado antes passa).
    const d = decidirNoNavegador({ modo: c.modo, classe, host, rotulo: alvo?.nome ?? "", destino, liberacoes: c.liberacoes, revisorLigado: false });
    if (d.tipo === "pessoa_faz") return { recusa: PESSOA_FAZ };
    if (d.tipo === "pede") {
      const pergunta = perguntaDaAcao(d.classe, alvo?.nome ?? ferramenta, host, destino);
      // ADR-177 (definido em 2026-11-20): a web do nod não tem o fluxo de passkey (WebAuthn) pronto; pagar pede o Touch ID
      // no app do Mac (`systemPreferences.promptTouchID`, pela fila da máquina) na hora de executar, por qualquer caminho
      // que a aprovação venha. Sem o app conectado, vale a confirmação comum, e o cartão diz isso (AVISO_SEM_TOUCH_ID).
      const comMac = d.touchId && (o.mac?.maquina(c.escopo) ?? null) !== null;
      const lembrar = d.podeLembrar && destino ? { host, destino } : null;
      const acao: AcaoPendente = { agenteId: c.plano.agenteId, turnoId: c.plano.turnoId, ferramenta, argumentos: args, ...(c.est.sessao.abaId ? { abaId: c.est.sessao.abaId } : {}), ...(d.touchId ? { touchId: true, pergunta: pergunta.replace(/\?$/, "") } : {}), ...(lembrar ? { lembrar } : {}) };
      const caixa = await caixaDoAlvo(c, args.alvo);
      const r = await o.dentro(c.escopo, async (dd) => {
        const pedido = await aprovar(dd, { turnoId: c.plano.turnoId, agenteId: c.plano.agenteId, conversaId: c.plano.conversaId, resumo: "Ação no navegador do bot", itens: [{ texto: pergunta, destino: { conector: "navegador", ferramenta: "executar", argumentos: { acaoId: randomUUID(), acao: o.cifrar(JSON.stringify(acao)) } } }] });
        if (pedido.events?.length) await dd.repos.events.gravarComOutbox(pedido.events);
        return pedido.data;
      });
      if (r.estado === "recusada") return { recusa: { erro: "recusada", erros: r.erros, instrucao: r.instrucao } };
      if (r.estado !== "pendente") throw new ErroDeDominio("estado_invalido");
      mudar(c.est, { controle: "precisa_de_voce", pedido: {
        tipo: "aprovacao", decisaoId: r.decisao_id, pergunta, botao: (alvo?.nome ?? "").slice(0, 80), classe: d.classe,
        touchId: comMac, avisoTouchId: d.touchId && !comMac ? textos(c.escopo).avisoSemConfirmacao : null, caixa,
        lembrar: lembrar ? { padrao: true, texto: textoDoLembrar(lembrar.destino) } : null,
        citacao: citacaoDoEnvio(c.est, d.classe),
      } });
      return { aguardar: r.decisao_id };
    }
    // XUM-69: a sonda antes da caixa: numa aba morta, nem a caixa vai ao daemon.
    if (ferramenta === "navegador_clicar" && !c.est.abaTravada) {
      const travou = await sondarClique(c);
      if (travou) return { saida: travou };
      c.sondado = true;
    }
    // O campo protegido (senha, código, cartão) não leva caixa: o efeito recusa sem tocar nele.
    const caixa = FERRAMENTAS_COM_ALVO_NA_TELA.has(ferramenta) && typeof args.alvo === "string" && !alvoSecreto(c.est, args.alvo) ? await caixaDoAlvo(c, args.alvo) : null;
    const saida = await comPasso(c, ferramenta, alvo, () => efeito(c, ferramenta, args), caixa);
    return { saida: { ...saida, conteudo: contarJanela(c.est, saida.conteudo) } };
  }

  /** A3: o que vai ser enviado, para a pessoa ler no cartão — o último texto que o bot preencheu nesta mesma página. */
  function citacaoDoEnvio(est: Estado, classe: string): string | null {
    const t = est.ultimoTexto;
    if (classe !== "enviar" || !t || t.url !== est.sessao.url) return null;
    const limpo = t.texto.replace(/\s+/g, " ").trim();
    return limpo ? (limpo.length > CITACAO_MAX ? `${limpo.slice(0, CITACAO_MAX - 1)}…` : limpo) : null;
  }

  const comoResultado = (d: Desfecho): ResultadoChamada => {
    if ("aguardar" in d) return { aguardar: d.aguardar };
    if ("recusa" in d) return resposta(d.recusa, true);
    return { ...resposta(d.saida.conteudo, d.saida.isError === true), ...(d.saida.imagem ? { imagem: { mimeType: "image/jpeg" as const, data: d.saida.imagem } } : {}) };
  };

  /** Um script: cada passo pelo mesmo portão; para no primeiro erro ou no primeiro que pede a pessoa. */
  async function script(c: Contexto, passos: readonly unknown[]): Promise<ResultadoChamada> {
    const feitos: Record<string, unknown>[] = [];
    const saidas = c.est.saidasDoBot;
    c.emScript = true;
    for (const [i, cru] of passos.slice(0, PASSOS_MAX).entries()) {
      const p = obj(cru);
      const nome = typeof p.ferramenta === "string" ? p.ferramenta : "";
      const args = obj(p.argumentos);
      const schema = (FERRAMENTAS_NAVEGADOR as Record<string, JsonSchema | undefined>)[nome];
      const erros = !schema || FORA_DO_SCRIPT.has(nome) ? [`passo ${i + 1}: ${nome || "(sem ferramenta)"} não roda num script`] : errosDoSchema(schema, args, `passo ${i + 1}`);
      if (erros.length) return resposta({ passos: feitos, parou_em: i + 1, erros, instrucao: "Corrija o passo e rode de novo a partir dele." }, true);
      let d: Desfecho;
      try { d = await passo(c, nome as NomeFerramentaNavegador, args); } catch (e) {
        if (!ehFalhaNavegador(e)) throw e;
        return resposta({ passos: feitos, parou_em: i + 1, ...saidaDaFalha(c.est, e).conteudo }, true);
      }
      if ("aguardar" in d) return { aguardar: d.aguardar };
      if ("recusa" in d) return resposta({ passos: feitos, parou_em: i + 1, ...d.recusa }, true);
      // A conferência do CAPTCHA escreve o desafio tipado na saída do passo; ela vem antes de o passo entrar no resumo.
      if (!d.saida.isError && CONFEREM_DESAFIO.has(nome)) await conferirDesafio(c, d.saida);
      feitos.push({ passo: i + 1, ferramenta: nome, ...d.saida.conteudo });
      if (d.saida.isError) return resposta({ passos: feitos, parou_em: i + 1 }, true);
      // Um CAPTCHA descoberto no meio do lote (ou a pessoa que assumiu) já tirou o controle do bot. Nenhum passo seguinte
      // toca o Chrome; a parada diz o mesmo que a trava do núcleo (e deixa o turno esperando por ela).
      const comAPessoa = await bloqueioDoNucleo(c, nome as NomeFerramentaNavegador);
      if (comAPessoa) return resposta({ passos: feitos, parou_em: i + 1, ...comAPessoa.conteudo });
      // Assumiu e devolveu durante o passo: o controle voltou, mas o resto do lote foi pensado para a página de antes.
      if (c.est.saidasDoBot !== saidas) return resposta({ passos: feitos, parou_em: i + 1, ...CONTROLE_MUDOU });
    }
    return resposta({ ok: true, passos: feitos });
  }

  /**
   * L1: o cartão "A Ada precisa entrar no Itaú". O site para casar os cofres é o da aba (a página onde o login vai), ou o
   * que o bot disse quando a aba ainda não abriu nada; o preenchimento confere de novo que a aba não mudou de site.
   */
  /** O pedido de ajuda (captcha, código, app do banco): a fala na conversa e o navegador com a pessoa (borda azul). */
  async function pedirAjuda(d: Deps, plano: Pick<PlanoTurno, "turnoId" | "agenteId" | "conversaId">, est: Estado, motivo: string, desafio: DesafioDetectado) {
    const codigo = desafio.tipo === "dois_fatores";
    // L4: o código de uso único entra pelo campo privado do cartão, nunca pelo chat (o pedido não aceita texto).
    const p = await (codigo ? perguntarSemTexto : perguntar)(d, { turnoId: plano.turnoId, agenteId: plano.agenteId, conversaId: plano.conversaId, tipo: "pergunta", texto: codigo ? FALA_DO_CODIGO(motivo) : FALA_DA_AJUDA(motivo) });
    if (p.events?.length) await d.repos.events.gravarComOutbox(p.events);
    // definido em 2026-11-20 (teste do dono): quem pede ajuda já entrega o navegador. A pessoa clica, rola e digita na hora,
    // sem um passo de "assumir"; a borda segue azul porque há pedido aberto, e devolver retoma o turno.
    mudar(est, { controle: "pessoa", passo: null, pedido: { tipo: "ajuda", decisaoId: p.data.decisao_id, motivo, desafio: desafioDaVista(desafio), codigo }, atividadeEm: agora() });
    return p.data;
  }

  /**
   * Depois de um passo que pode mostrar um CAPTCHA: se a página mostra um, o nod entrega o navegador à pessoa. Uma vez por
   * URL (devolvido na mesma página, o bot segue). Visto, confere de novo depois de `msDesafio`: o que passa sozinho some.
   */
  async function conferirDesafio(c: Contexto, saida: Saida): Promise<void> {
    // XUM-60: com o controle fora do bot, nem a leitura do CAPTCHA toca a página da pessoa.
    if (c.est.urlDoSegredo || !botPodeAgir(c.est.vista.controle)) return;
    const s = sessao(c.plano.agenteId);
    const ver = async () => lerSinaisDaPagina(await c.motor.avaliar(s, DETECTAR_DESAFIO).catch(() => null));
    const sinais = await ver();
    if (!sinais.captcha) {
      // XUM-74: segundo fator e permissão saem tipados na resposta, com o caminho de saída, sem entregar o navegador
      // sozinhos (um campo de código ou uma permissão negada nem sempre param a tarefa). A janela do site já veio da leitura.
      const achado = classificarDesafio({ sinais });
      if (achado && !("desafio" in saida.conteudo)) saida.conteudo = { ...saida.conteudo, desafio: achado };
      return;
    }
    const url = await c.motor.url(s).catch(() => c.est.sessao.url);
    if (url && url === c.est.desafioEm) return;
    let captcha = sinais;
    if (msDesafio > 0) { await new Promise((ok) => setTimeout(ok, msDesafio)); captcha = await ver(); if (!captcha.captcha) return; }
    if (!botPodeAgir(c.est.vista.controle)) return;
    c.est.desafioEm = url || null;
    const host = hostDe(url) || "o site";
    const desafio = classificarDesafio({ sinais: { ...captcha, codigo: false, permissoes: [] } })!;
    adiantarImagem(c.est);
    await focarAbaAtiva(c.est, c.motor);
    // NOD-507 (revisão): a aba veio do Mac (uma ida e volta); a pessoa pode ter parado o bot ou assumido no meio.
    const p = await o.dentro(c.escopo, async (d) => (botPodeAgir(c.est.vista.controle) && await turnoPermitido(d, c.plano.turnoId, c.plano.agenteId)
      ? pedirAjuda(d, c.plano, c.est, `${host} pede para provar que é gente (CAPTCHA). Resolva na tela e devolva para mim.`, desafio)
      : null));
    if (!p) return;
    renovarVista(c.est);
    saida.conteudo = { ...saida.conteudo, desafio_humano: desafio, pedido: p, instrucao: INSTRUCAO_DO_DESAFIO };
  }

  async function pedirLogin(escopo: Escopo, plano: PlanoTurno, est: Estado, site: string, motivo: string, nome: string): Promise<ResultadoChamada> {
    const motor = motorDe(est);
    const hostPedido = hostDoSite(site);
    const reconciliada = motor && est.vivo ? await reconciliarAbaAtiva(est, motor, plano.pastaDoBot).catch(() => null) : null;
    const urlAtual = est.sessao.url;
    if (motor && reconciliada?.religou && hostPedido && itemCasaComHost(urlAtual, hostPedido) && /^https?:/iu.test(urlAtual) && !/(?:login|sign[\s_-]?in|auth)/iu.test(new URL(urlAtual).pathname)) {
      const campos = await motor.camposDeLogin(sessao(plano.agenteId, plano.pastaDoBot)).catch(() => ({ usuario: false, senha: false, codigo: false }));
      if (!campos.usuario && !campos.senha) return { ok: true, conteudo: JSON.stringify({ estado: "sessao_atual_confirmada", url: urlAtual, instrucao: "A aba ativa já está numa sessão sem campos de login. Leia a página antes de pedir entrada." }), confianca: "confiavel" };
    }
    const daAba = /^https?:/i.test(urlAtual) ? hostDe(urlAtual) : "";
    const host = daAba || hostDoSite(site);
    // Prova real (2026-11-20): o modelo passou a URL inteira ("https://…/login") e o cartão dizia "precisa entrar no
    // https://…/login". Com esquema ou caminho, o cartão e a fala ficam com o domínio; um nome solto ("Itaú") fica.
    site = /[:/]/.test(site) ? hostDoSite(site) || site : site;
    if (motor && est.vivo) adiantarImagem(est);
    // NOD-507: o painel que abre com o pedido mostra a aba em que o bot está, com quadro novo (renovarVista no fim).
    const [{ opcoes, podeTrazerDoChrome }] = await Promise.all([montarOpcoes(escopo, plano.agenteId, host), motor ? focarAbaAtiva(est, motor) : undefined]);
    const r = await o.dentro(escopo, async (d): Promise<ResultadoChamada> => {
      const mudou = await conferirDeNovo(d, plano, est, nome);
      if (mudou) return mudou;
      const texto = FALA_DO_LOGIN(site, motivo);
      const p = await perguntarSemTexto(d, { turnoId: plano.turnoId, agenteId: plano.agenteId, conversaId: plano.conversaId, tipo: "pergunta", texto });
      if (p.events?.length) await d.repos.events.gravarComOutbox(p.events);
      est.loginHost = host || null;
      est.loginUrl = daAba ? est.sessao.url : host ? `https://${host}/` : null;
      est.cutucadoEm = agora();
      // definido em 2026-11-20 (teste do dono): o pedido de login já entrega o navegador à pessoa. O cartão segue com o
      // cofre, o 1Password e o Bitwarden; se ela digitar na página, a captura (L5) já está ligada para o "Guardar no cofre?".
      if (host) comecarCaptura(est, host); else limparCaptura(est);
      mudar(est, { controle: "pessoa", atividadeEm: agora(), passo: null, pedido: { tipo: "login", decisaoId: p.data.decisao_id, site, motivo, opcoes, podeTrazerDoChrome, etapa: "escolher", erro: null } });
      return { ok: true, conteudo: JSON.stringify(p.data), confianca: "confiavel" };
    });
    if (est.vista.pedido?.tipo === "login") renovarVista(est);
    return r;
  }

  /**
   * NOD-507 (revisão): trazer a aba é uma ida e volta ao Mac entre a conferência da chamada (o turno vale, o bot pode agir)
   * e o pedido. No meio, a pessoa pode ter parado o bot ou assumido o navegador: confere de novo dentro da transação do
   * pedido, com as respostas da chamada (parada_ativa; a pessoa no controle; aguardando a pessoa). null = segue.
   */
  async function conferirDeNovo(d: Deps, plano: PlanoTurno, est: Estado, nome: string): Promise<ResultadoChamada | null> {
    if (!await turnoPermitido(d, plano.turnoId, plano.agenteId)) {
      const n = await registrarNegacao(d, { turnoId: plano.turnoId, agenteId: plano.agenteId, conversaId: plano.conversaId, nome, motivo: "parada_ativa", classe: "ferramenta_negada", autoria: plano.autoria });
      if (n.events?.length) await d.repos.events.gravarComOutbox(n.events);
      return { ok: false, negacao: n.data };
    }
    if (botPodeAgir(est.vista.controle)) return null;
    if (est.vista.controle === "pessoa" && !est.vista.pedido) {
      est.turnoEsperando = plano.turnoId;
      return { ok: true, conteudo: JSON.stringify(PESSOA_NO_CONTROLE), confianca: "confiavel" };
    }
    return { ok: true, conteudo: JSON.stringify(AGUARDANDO_PESSOA), confianca: "confiavel" };
  }

  /**
   * NOD-507: o `navegador_pedir_ajuda` traz a aba do bot para frente antes do pedido (fora da transação: no Mac é uma ida
   * e volta pela fila) e, com o pedido já na vista, pede o quadro novo.
   */
  async function pedirAjudaNaAba(escopo: Escopo, plano: PlanoTurno, nome: string, a: { est: Estado; motor: MotorNavegador; motivo: string; tipo: TipoDesafioNavegador }): Promise<ResultadoChamada> {
    adiantarImagem(a.est);
    await focarAbaAtiva(a.est, a.motor);
    // XUM-74: a página confere o tipo declarado. `outro` com um sinal concreto (campo de código, CAPTCHA, permissão negada)
    // vira esse tipo; o campo de código abre o campo privado. Um tipo concreto declarado nunca é trocado.
    const s = sessao(plano.agenteId, plano.pastaDoBot);
    const sinais = a.est.urlDoSegredo ? null : lerSinaisDaPagina(await a.motor.avaliar(s, DETECTAR_DESAFIO).catch(() => null));
    const desafio = tipoDoPedidoDeAjuda(a.tipo, sinais ? classificarDesafio({ sinais }) : null);
    const r = await o.dentro(escopo, async (d): Promise<ResultadoChamada> => {
      const mudou = await conferirDeNovo(d, plano, a.est, nome);
      if (mudou) return mudou;
      return { ok: true, conteudo: JSON.stringify({ ...await pedirAjuda(d, plano, a.est, a.motivo, desafio), desafio }), confianca: "confiavel" };
    });
    if (a.est.vista.pedido?.tipo === "ajuda") renovarVista(a.est);
    return r;
  }

  /**
   * A2: o combinado de antemão. O bot diz o que vai fazer e o teto (ou o destino); a pessoa responde uma vez, e a resposta
   * grava em `liberacoes` (o teto por site, o destino por site). "Me pergunte antes" = recusar: nada é gravado. O teto de
   * dinheiro também passa pelo Touch ID (ADR-177).
   */
  async function combinar(d: Deps, escopo: Escopo, plano: PlanoTurno, est: Estado, args: Record<string, unknown>): Promise<ResultadoChamada> {
    const host = hostDoSite(String(args.site ?? "")) || (/^https?:/i.test(est.sessao.url) ? hostDe(est.sessao.url) : "");
    const ateCentavos = typeof args.ate_valor_centavos === "number" && Number.isSafeInteger(args.ate_valor_centavos) && args.ate_valor_centavos > 0 ? args.ate_valor_centavos : null;
    const destino = typeof args.destino === "string" && args.destino.trim() ? args.destino.replace(/\s+/g, " ").trim().slice(0, 120) : null;
    if (!host || (ateCentavos === null && destino === null)) return resposta({ erro: "combinado_incompleto", instrucao: "Diga o site (domínio, como tap.pt) e o teto em centavos (ate_valor_centavos) ou o destino do envio (destino)." }, true);
    const t = textoDoCombinar({ host, oQue: String(args.o_que ?? ""), ateCentavos, destino });
    const acao: AcaoPendente = { tipo: "combinar", agenteId: plano.agenteId, turnoId: plano.turnoId, host, ateCentavos, destino, touchId: ateCentavos !== null, pergunta: t.titulo };
    const pedido = await aprovar(d, { turnoId: plano.turnoId, agenteId: plano.agenteId, conversaId: plano.conversaId, resumo: t.texto, itens: [{ texto: t.titulo, destino: { conector: "navegador", ferramenta: "executar", argumentos: { acaoId: randomUUID(), acao: o.cifrar(JSON.stringify(acao)) } } }] });
    if (pedido.events?.length) await d.repos.events.gravarComOutbox(pedido.events);
    if (pedido.data.estado === "recusada") return resposta({ erro: "recusada", erros: pedido.data.erros, instrucao: pedido.data.instrucao }, true);
    if (pedido.data.estado !== "pendente") throw new ErroDeDominio("estado_invalido");
    mudar(est, { controle: "precisa_de_voce", passo: null, pedido: { tipo: "combinar", decisaoId: pedido.data.decisao_id, titulo: t.titulo, texto: t.texto, sim: t.sim, nao: t.nao, touchId: ateCentavos !== null && (o.mac?.maquina(escopo) ?? null) !== null } });
    return { aguardar: pedido.data.decisao_id };
  }

  /** O pedido aberto para a pessoa já foi respondido (ou venceu): o controle volta ao bot. */
  async function pedidoResolvido(d: Deps, est: Estado): Promise<boolean> {
    if ((est.vista.controle !== "precisa_de_voce" && est.vista.controle !== "pessoa") || !est.vista.pedido) return false;
    const decisao = await d.repos.decisoes.buscar(est.vista.pedido.decisaoId);
    return !decisao || (decisao.estado !== "pendente" && decisao.estado !== "reaberta");
  }

  /**
   * XUM-89: o contexto durável do turno (ADR-204): a tarefa vem do turno no banco, não só do plano (o turno da conversa
   * promovido a tarefa no meio, ADR-187, segue com o plano antigo). A conversa cuja última chamada foi um turno que agora
   * é desta tarefa passa a aba a ela (mesma aba, mesma geração). Guarda também o nome do contexto para a vista.
   */
  async function donoDoTurno(d: Deps, est: Estado, p: { turnoId: string; agenteId: string; conversaId: string; trabalhoId?: string }): Promise<DonoBrowserSession> {
    const turno = await d.repos.turnos.buscar(p.turnoId);
    const dono = donoDaBrowserSession({ tenantId: est.escopo.tenantId, agenteId: p.agenteId, conversaId: p.conversaId, trabalhoId: turno?.trabalhoId || p.trabalhoId });
    const chave = chaveDoDono(dono);
    const conhecidos = [...(est.sessao.dono ? [{ dono: est.sessao.dono, turnoId: est.sessao.donoTurnoId }] : []), ...est.sessao.donosGuardados()];
    if (dono.recurso === "tarefa" && !conhecidos.some((c) => chaveDoDono(c.dono) === chave)) {
      for (const c of conhecidos) {
        if (c.dono.recurso !== "conversa" || !c.turnoId) continue;
        const anterior = c.turnoId === p.turnoId ? turno : await d.repos.turnos.buscar(c.turnoId);
        if (anterior && anterior.trabalhoId === dono.recursoId && anterior.conversaId === c.dono.recursoId && est.sessao.transferir(c.dono, dono, agora(), p.turnoId)) break;
      }
    }
    if (!est.rotulos.has(chave)) {
      if (est.rotulos.size >= 64) est.rotulos.delete(est.rotulos.keys().next().value!);
      est.rotulos.set(chave, await rotuloDoContexto(d, dono));
    }
    return dono;
  }

  /** XUM-89: o nome do contexto na vista: a tarefa pelo título; a conversa como "Conversa" (ou "Sala"). Nunca falha. */
  async function rotuloDoContexto(d: Deps, dono: DonoBrowserSession): Promise<RotuloDaAba> {
    try {
      if (dono.recurso === "tarefa") return { tipo: "tarefa", titulo: (await d.repos.trabalhos.buscar(dono.recursoId))?.titulo.trim().slice(0, 80) || "Tarefa" };
      return { tipo: "conversa", titulo: (await d.repos.conversas.buscar(dono.recursoId))?.tipo === "sala" ? "Sala" : "Conversa" };
    } catch {
      return { tipo: dono.recurso, titulo: dono.recurso === "tarefa" ? "Tarefa" : "Conversa" };
    }
  }

  /** A pessoa segura o navegador (pedido ainda aberto, ela no controle ou gravando uma tarefa). */
  const seguradoPelaPessoa = async (d: Deps, est: Estado): Promise<boolean> => est.gravacao !== null || (esperaAPessoa(est) && !(await pedidoResolvido(d, est)));

  /** Quantos outros contextos (além deste) ainda trabalham: o último turno de cada um não acabou. */
  async function contextosTrabalhando(d: Deps, est: Estado, dono: DonoBrowserSession): Promise<number> {
    const chave = chaveDoDono(dono);
    const outros = [...(est.sessao.dono ? [{ dono: est.sessao.dono, turnoId: est.sessao.donoTurnoId }] : []), ...est.sessao.donosGuardados()].filter((x) => chaveDoDono(x.dono) !== chave);
    let n = 0;
    for (const x of outros) {
      const t = x.turnoId ? await d.repos.turnos.buscar(x.turnoId) : null;
      if (t && t.estado !== "concluido" && t.estado !== "interrompido") n++;
    }
    return n;
  }

  /** O contexto chega de outro (não é o da frente). */
  const deOutroContexto = (est: Estado, dono: DonoBrowserSession): boolean => est.sessao.dono !== null && chaveDoDono(est.sessao.dono) !== chaveDoDono(dono);

  /**
   * XUM-89: uma operação por vez no Chrome de cada bot, de qualquer conversa ou tarefa: a troca de aba e a ferramenta
   * andam juntas, e a da outra conversa espera esta acabar (segundos), em vez de ouvir "ocupado". Não é reentrante: só a
   * borda (a chamada do bot, a ação aprovada, a troca de aba da pessoa) passa por aqui.
   */
  // Revisão do PR #569: a espera aqui vira `fila` na telemetria. É ela que o gatilho de reversão da ADR-210 mede: a fila
  // do motor, logo abaixo, já recebe as operações uma por vez e nunca vê espera entre conversas.
  const travas = criarFilaPorAba({
    agora,
    observar: (agenteId, esperaMs, aFrente) => medir(agenteId, { tipo: "fila", lugar: estados.get(agenteId)?.vista.lugar.tipo ?? "nod", espera_ms: esperaMs, a_frente: aFrente }),
  });
  const naTrava = <T>(est: Estado, fn: () => Promise<T>): Promise<T> => travas(`bot:${est.vista.agenteId}`, fn, est.vista.agenteId);

  /** XUM-89: o estado do portão que é de cada contexto (a leitura, o seletor de arquivo, a aba travada…), guardado na troca. */
  type ExtrasGuardados = Pick<Estado, "leitura" | "seletorArquivo" | "falhaDoAlvo" | "ultimoTexto" | "janelaPendente" | "traducaoRefs" | "opcoesDaLeitura"> & { abaTravada: string | null; ultimaPagina: string | null };
  function extrasDe(est: Estado): ExtrasDoContexto {
    return {
      guardar: (): ExtrasGuardados => ({ leitura: est.leitura, seletorArquivo: est.seletorArquivo, falhaDoAlvo: est.falhaDoAlvo, ultimoTexto: est.ultimoTexto, janelaPendente: est.janelaPendente, traducaoRefs: est.traducaoRefs, opcoesDaLeitura: est.opcoesDaLeitura, abaTravada: est.abaTravada ?? null, ultimaPagina: est.ultimaPagina ?? null }),
      restaurar: (x) => {
        const e = (x ?? {}) as Partial<ExtrasGuardados>;
        est.leitura = e.leitura ?? null;
        est.seletorArquivo = e.seletorArquivo ?? null;
        est.falhaDoAlvo = e.falhaDoAlvo ?? null;
        est.ultimoTexto = e.ultimoTexto ?? null;
        est.janelaPendente = e.janelaPendente ?? null;
        est.traducaoRefs = e.traducaoRefs ?? null;
        est.opcoesDaLeitura = e.opcoesDaLeitura ?? null;
        est.abaTravada = e.abaTravada ?? null;
        est.ultimaPagina = e.ultimaPagina ?? null;
      },
    };
  }

  /** XUM-65: a aba de onde a janela do site saiu (a posse dela é a de quem a abriu). */
  const abertaPorDe = (est: Estado) => (id: string): string | null => est.janelas.janelas.get(id)?.abertaPor ?? null;

  /**
   * XUM-89: põe o contexto do turno na frente, sob a trava do bot. O mesmo contexto só renova. Outro guarda o da frente e
   * volta à aba dele; sem aba (o primeiro uso desta conversa com o Chrome já atendendo outra), ganha uma aba nova no MESMO
   * Chrome. As abas de quem saiu pelo teto fecham. Recusa só com a pessoa segurando o navegador numa aba de outro contexto
   * (ou a aba anônima de outro ainda trabalhando). null = pode seguir.
   */
  async function entrarNoContexto(est: Estado, motor: MotorNavegador | null, dono: DonoBrowserSession, p: { turnoId: string; pastaDoBot?: string }, anonimaLivre = false): Promise<Record<string, unknown> | null> {
    const deOutro = deOutroContexto(est, dono);
    if (deOutro && (est.gravacao !== null || esperaAPessoa(est))) return PESSOA_EM_OUTRA_ABA;
    // A aba anônima de um contexto que já terminou acabou antes da vaga (`chamarNoPortao`); a de quem ainda trabalha segura.
    if (deOutro && est.vista.perfil === "anonima" && !anonimaLivre) return ANONIMA_DE_OUTRA;
    const s = sessao(est.vista.agenteId, p.pastaDoBot);
    // Revisão do PR #569: as abas que apareceram desde a última operação (a janela que o site abriu logo depois do clique)
    // são vistas ANTES de a frente mudar: são de quem estava na frente, nunca de quem chega.
    let abas = deOutro && motor && est.vivo ? await motor.abas(s) : null;
    if (abas) {
      notarJanelas(est, abas);
      est.sessao.adotarAbas(abas, abertaPorDe(est));
    }
    const vinculo = est.sessao.vincular(dono, agora(), { turnoId: p.turnoId, extras: extrasDe(est) });
    if (est.sessao.contextos() <= 1 || !motor || !est.vivo) return null;
    abas ??= await motor.abas(s);
    notarJanelas(est, abas);
    est.sessao.adotarAbas(abas, abertaPorDe(est));
    const orfas = est.sessao.abasOrfas.splice(0);
    if (orfas.length) {
      for (const id of orfas) await motor.abaFechar(s, id).catch(() => undefined);
      abas = await motor.abas(s);
      est.sessao.adotarAbas(abas, abertaPorDe(est));
    }
    const minhas = est.sessao.abasDaFrente(abas);
    if (minhas.length === 0) {
      if (!est.sessao.temAbaDeOutro(abas)) return null;
      // A aba nova é do nod (não é janela do site: a observação dela fica dentro de `abrindoPeloNod`) e já nasce do
      // contexto da frente.
      const antes = new Set(abas.map((a) => a.id));
      abas = await abrindoPeloNod(est, async () => {
        await motor.abaNova(s);
        const depois = await motor.abas(s);
        notarJanelas(est, depois);
        return depois;
      });
      const nova = abas.find((a) => !antes.has(a.id) && a.ativa) ?? abas.find((a) => !antes.has(a.id));
      est.sessao.adotarAbas(abas, abertaPorDe(est));
      if (nova) est.sessao.confirmar(nova, nova.url);
      log("info", "navegador_contexto_aba_nova", { agente_id: est.vista.agenteId, contextos: est.sessao.contextos(), abas: abas.length });
    } else {
      const alvo = minhas.find((a) => a.id === est.sessao.abaId) ?? minhas.find((a) => a.ativa) ?? minhas[0]!;
      if (!alvo.ativa) {
        await motor.abaTrocar(s, alvo.id);
        abas = await motor.abas(s);
      }
      const agoraAtiva = abas.find((a) => a.id === alvo.id) ?? alvo;
      // A mesma aba de antes mantém o target e as refs (a leitura desta conversa continua valendo); outra aba é geração nova.
      if (alvo.id !== est.sessao.abaId || est.sessao.targetId === null) est.sessao.confirmar(agoraAtiva, agoraAtiva.url);
    }
    aplicarAbas(est, abas, true);
    if (vinculo === "trocou") renovarVista(est);
    return null;
  }

  /**
   * XUM-89 (medido no Chromium real, agent-browser 0.43): as refs (`@eN`) moram no daemon e valem para o ÚLTIMO snapshot,
   * de qualquer aba. Quando outra conversa leu no meio, a ref desta é desconhecida no daemon ("Unknown ref") ou seria de
   * outra página. Antes de usar uma ref, o portão relê a aba desta conversa (já na frente, sob a trava) e traduz cada ref da
   * leitura dela para a do daemon pelo papel e pelo nome: a mesma ref se bate; senão a única com o mesmo papel e nome. A
   * ref sem tradução segura não chega ao motor (alvo inválido, "leia de novo"). Devolve o motor que traduz (ou o de sempre).
   */
  async function refsDoDaemon(est: Estado, motor: MotorNavegador, pastaDoBot: string | undefined, argsComRef: readonly Record<string, unknown>[] | "todos"): Promise<ReadonlyMap<string, string> | null> {
    const chave = est.sessao.dono ? chaveDoDono(est.sessao.dono) : null;
    if (!chave || est.sessao.contextos() <= 1) return null;
    if (est.refsDoDaemon !== chave) {
      const usaRef = argsComRef === "todos" || argsComRef.some((a) => CHAVES_COM_REF.some((k) => typeof a[k] === "string" && ehRef(a[k])));
      const refs = est.sessao.refs;
      if (!usaRef || !refs) return null;
      const l = await motor.snapshot(sessao(est.vista.agenteId, pastaDoBot), est.opcoesDaLeitura ?? { soInterativos: true });
      est.refsDoDaemon = chave;
      est.traducaoRefs = l.url === est.sessao.url ? traduzirRefs(refs, l.refs) : new Map();
      log("info", "navegador_refs_traduzidas", { agente_id: est.vista.agenteId, refs: Object.keys(refs).length, traduzidas: est.traducaoRefs.size, mesma_pagina: l.url === est.sessao.url });
    }
    return est.traducaoRefs;
  }
  /** O motor da operação: o de sempre, ou o que traduz as refs (sem `await` no motor: o falso dos testes responde a `then`). */
  async function comRefsDoDaemon(est: Estado, motor: MotorNavegador, pastaDoBot: string | undefined, argsComRef: readonly Record<string, unknown>[] | "todos"): Promise<{ motor: MotorNavegador }> {
    const traducao = await refsDoDaemon(est, motor, pastaDoBot, argsComRef);
    return { motor: traducao ? motorQueTraduz(motor, traducao) : motor };
  }

  /** A chamada de uma ferramenta do bot pelo portão (catálogo, plano, dono, lugar, controle e o passo). */
  async function chamarNoPortao(escopo: Escopo, plano: PlanoTurno, nome: string, argumentos: unknown): Promise<ResultadoChamada> {
    const args = obj(argumentos);
    type Entrar = { entrar: { est: Estado; dono: DonoBrowserSession; site: string; motivo: string } };
    /** NOD-502: o aparelho só está reconectando; a chamada sai da transação para esperar por ele e volta uma vez. */
    type Reconectando = { reconectando: true };
    type Ajuda = { ajuda: { est: Estado; dono: DonoBrowserSession; motor: MotorNavegador; motivo: string; tipo: TipoDesafioNavegador } };
    const podeEsperar = o.aguardarAparelho !== undefined && !reconexoesEsperadas.has(plano.turnoId);
    const dentroDaChamada = (esperar: boolean) => o.dentro(escopo, async (d): Promise<ResultadoChamada | Entrar | Reconectando | Ajuda | Contexto & { ferramenta: NomeFerramentaNavegador; args: Record<string, unknown>; dono: DonoBrowserSession; anonimaLivre: boolean; outrosTrabalhando: number }> => {
      const negar = async (motivo: "parada_ativa" | "fora_do_catalogo" | "args_invalidos" | "capacidade_desligada" | "plano_expirado") => {
        const n = await registrarNegacao(d, { turnoId: plano.turnoId, agenteId: plano.agenteId, conversaId: plano.conversaId, nome, motivo, classe: "ferramenta_negada", autoria: plano.autoria });
        if (n.events?.length) await d.repos.events.gravarComOutbox(n.events);
        return { ok: false as const, negacao: n.data };
      };
      if (plano.tenantId !== escopo.tenantId || plano.autoria.conta_de_execucao !== escopo.pessoaId || !plano.catalogo.ferramentas.some((f) => f.nome === nome && f.origem === "navegador")) return negar("fora_do_catalogo");
      if (plano.expiraEm <= d.agora()) return negar("plano_expirado");
      if (!await turnoPermitido(d, plano.turnoId, plano.agenteId)) return negar("parada_ativa");
      const schema = (FERRAMENTAS_NAVEGADOR_DIRETAS as Record<string, JsonSchema | undefined>)[nome];
      if (!schema || errosDoSchema(schema, argumentos).length) return negar("args_invalidos");
      if (nome === "navegador_buscar") {
        const b = buscarNoCatalogo(String(args.busca));
        return { ok: true, conteudo: JSON.stringify({ ferramentas: b.resultados, ...(b.resultados.length ? {} : { todas: b.todos }), instrucao: "Chame com navegador_usar {ferramenta, argumentos}." }), confianca: "confiavel" };
      }
      let ferramenta = nome as NomeFerramentaNavegador;
      let argsDaFerramenta = args;
      if (nome === "navegador_usar") {
        const alvo = String(args.ferramenta);
        argsDaFerramenta = obj(args.argumentos);
        if (!ehDoCatalogo(alvo) || errosDoSchema(FERRAMENTAS_NAVEGADOR[alvo], argsDaFerramenta).length) return negar("args_invalidos");
        ferramenta = alvo;
      }
      // Os passos levam nomes de botão e de página tirados do site: voltam não confiáveis, como a leitura (ADR-026).
      if (ferramenta === "navegador_tarefa_ensinada") return { ok: true, conteudo: JSON.stringify(tarefasParaOBot(await d.repos.navegadorTarefas.doAgente(plano.agenteId), argsDaFerramenta.nome)), confianca: "nao_confiavel" };
      const est = estadoDe(escopo, plano.agenteId);
      // XUM-89: o contexto (tarefa ou conversa) vem antes de qualquer coisa que mexa no estado ou no motor (o turno, o
      // lugar, que pode fechar o Chrome, e o aviso de fora do ar). Outra conversa nunca ouve "ocupado": ela ganha a aba
      // dela no mesmo Chrome (`entrarNoContexto`, sob a trava). Só a pessoa segurando a aba de outro contexto a faz esperar.
      const dono = await donoDoTurno(d, est, plano);
      let anonimaLivre = false;
      if (deOutroContexto(est, dono)) {
        if (await seguradoPelaPessoa(d, est)) return { ok: true, conteudo: JSON.stringify(PESSOA_EM_OUTRA_ABA), confianca: "confiavel" };
        if (est.vista.perfil === "anonima") {
          const t = est.sessao.donoTurnoId ? await d.repos.turnos.buscar(est.sessao.donoTurnoId) : null;
          if (t && t.estado !== "concluido" && t.estado !== "interrompido") return { ok: true, conteudo: JSON.stringify(ANONIMA_DE_OUTRA), confianca: "confiavel" };
          anonimaLivre = true;
        }
      }
      // Revisão do PR #569: trocar de perfil fecha o Chrome; só a outra conversa que AINDA trabalha segura a troca (a que
      // terminou não segura nada, ADR-210). Conferido aqui, onde o banco diz quais turnos acabaram.
      const outrosTrabalhando = ferramenta === "navegador_abrir" && ehPerfil(argsDaFerramenta.perfil) ? await contextosTrabalhando(d, est, dono) : 0;
      est.turnoId = plano.turnoId;
      lembrarTurno(est, plano.turnoId);
      const lugar = await decidirLugar(d, est);
      if (lugar.tipo === "espera") {
        if (esperar && lugar.motivo === "aparelho_reconectando") return { reconectando: true };
        let instrucao = lugar.instrucao;
        if (lugar.motivo === "aparelho_desligado" && !cartoesDaEspera.has(plano.turnoId)) {
          cartoesDaEspera.add(plano.turnoId);
          if (cartoesDaEspera.size > 500) { const velho = cartoesDaEspera.values().next().value; if (velho) cartoesDaEspera.delete(velho); }
          instrucao = (await (o.cartaoDaEspera ?? cartaoDaEspera)(d, plano)) ?? instrucao;
        }
        return { ok: true, isError: true, conteudo: JSON.stringify({ erro: "espera", instrucao }), confianca: "confiavel" };
      }
      const motor = motorDe(est);
      if (!motor) return { ok: true, isError: true, conteudo: JSON.stringify({ erro: "indisponivel", instrucao: `${o.motivoIndisponivel ?? "O navegador do bot não está ligado neste servidor."} Nada foi executado; siga com o que dá sem ele e diga em uma frase o que ficou de fora.` }), confianca: "confiavel" };
      const agente = await d.repos.agentes.buscar(plano.agenteId);
      if (agente?.soLeitura === true && !PERMITIDAS_EM_SO_LEITURA.has(ferramenta)) return negar("capacidade_desligada");
      if (await pedidoResolvido(d, est)) mudar(est, { controle: "bot", pedido: null });
      // 2026-11-22 (teste do dono): a mensagem nova da pessoa, mandada depois de ela assumir à mão, devolve o navegador —
      // como a mensagem nova já dispensa o pedido de login e de ajuda (ADR-191). Só o turno da conversa (a mensagem dela);
      // a retomada de um turno antigo não tira o navegador da mão dela.
      if (est.vista.controle === "pessoa" && !est.vista.pedido && !est.gravacao && est.assumidoEm !== null && !deOutroContexto(est, dono)) {
        const turno = await d.repos.turnos.buscar(plano.turnoId);
        if (turno?.origem === "conversa" && turno.criadoEm > est.assumidoEm) soltarDaPessoa(est);
      }
      if (!botPodeAgir(est.vista.controle)) {
        if (est.vista.controle === "pessoa" && !est.vista.pedido) {
          est.turnoEsperando = plano.turnoId;
          return { ok: true, conteudo: JSON.stringify(PESSOA_NO_CONTROLE), confianca: "confiavel" };
        }
        return { ok: true, conteudo: JSON.stringify(AGUARDANDO_PESSOA), confianca: "confiavel" };
      }
      // L1: o cartão de login monta as opções fora da transação (o Mac pode levar uns segundos para listar o cofre).
      if (ferramenta === "navegador_entrar") return { entrar: { est, dono, site: String(args.site).slice(0, 300), motivo: String(args.motivo).slice(0, 300) } };
      if (ferramenta === "navegador_pedir_ajuda") {
        // XUM-60: o tipo declarado decide o fluxo; `codigo: true` (o contrato antigo) vira dois_fatores.
        const declarado = (TIPOS_DESAFIO_NAVEGADOR as readonly unknown[]).includes(argsDaFerramenta.tipo) ? argsDaFerramenta.tipo as TipoDesafioNavegador : null;
        const tipo = declarado ?? (argsDaFerramenta.codigo === true ? "dois_fatores" : "outro");
        return { ajuda: { est, dono, motor, motivo: String(argsDaFerramenta.motivo).slice(0, 300), tipo } };
      }
      if (ferramenta === "navegador_combinar") return combinar(d, escopo, plano, est, argsDaFerramenta);
      const modo = modoNoTurno(agente?.modoAprovacao, plano.autoria) ?? "manual";
      const liberacoes = await d.repos.navegadorPreferencias.liberacoes(plano.agenteId);
      return { escopo, plano, est, motor, modo, liberacoes, ferramenta, args: argsDaFerramenta, dono, anonimaLivre, outrosTrabalhando };
    });
    let r = await dentroDaChamada(podeEsperar);
    if ("reconectando" in r) {
      reconexoesEsperadas.add(plano.turnoId);
      if (reconexoesEsperadas.size > 500) { const velho = reconexoesEsperadas.values().next().value; if (velho) reconexoesEsperadas.delete(velho); }
      const voltou = await aguardarReconexao(escopo, plano.agenteId);
      log("info", "navegador_reconexao_esperada", { agente_id: plano.agenteId, turno_id: plano.turnoId, voltou });
      r = await dentroDaChamada(false);
      if ("reconectando" in r) return { ok: true, isError: true, conteudo: JSON.stringify({ erro: "espera" }), confianca: "confiavel" };
    }
    /** XUM-89: a recusa de `entrarNoContexto` (a pessoa segura a aba de outra conversa), sem tocar no motor. */
    const recusaDoContexto = (x: Record<string, unknown>): ResultadoChamada => ({ ok: true, conteudo: JSON.stringify(x), confianca: "confiavel" });
    if ("entrar" in r) {
      const e = r.entrar;
      return naTrava(e.est, () => comFerramenta(e.est, async () => {
        const recusa = await entrarNoContexto(e.est, motorDe(e.est), e.dono, plano);
        return recusa ? recusaDoContexto(recusa) : pedirLogin(escopo, plano, e.est, e.site, e.motivo, nome);
      }));
    }
    if ("ajuda" in r) {
      const a = r.ajuda;
      return naTrava(a.est, () => comFerramenta(a.est, async () => {
        const recusa = await entrarNoContexto(a.est, a.motor, a.dono, plano);
        return recusa ? recusaDoContexto(recusa) : pedirAjudaNaAba(escopo, plano, nome, a);
      }));
    }
    if (!("est" in r)) return r;
    const c = r;
    return naTrava(c.est, () => comFerramenta(c.est, async () => {
      const vemDeQueda = !c.est.vivo && c.est.vista.estado === "erro";
      // XUM-66: a troca de perfil é explícita e acontece antes de pedir a vaga (o Chrome do outro perfil fecha primeiro).
      // XUM-89: a aba anônima de outro contexto que já terminou acaba aqui, ANTES da vaga (revisão do PR #569: depois da
      // vaga, a troca deixava o Chrome religado com `vivo = false`, fora da cota e do varredor, e desfazia o perfil que
      // esta chamada pediu). Nada dela passa adiante: o perfil pedido abaixo começa do zero.
      if (c.anonimaLivre && deOutroContexto(c.est, c.dono) && c.est.vista.perfil === "anonima") await trocarPerfil(c.est, "persistente");
      // XUM-89: fechar o Chrome levaria a aba de outra conversa junto: com outro contexto ainda trabalhando, o perfil não troca.
      if (c.ferramenta === "navegador_abrir" && ehPerfil(c.args.perfil) && c.args.perfil !== (c.est.vista.perfil ?? "persistente")) {
        if (c.est.vivo && c.outrosTrabalhando > 0) return resposta(PERFIL_EM_USO, true);
        await trocarPerfil(c.est, c.args.perfil);
      }
      if (!(await vaga(c.est))) return { ok: true, conteudo: JSON.stringify(NA_FILA), confianca: "confiavel" };
      if (vemDeQueda) await retomarDaQueda(c.est, c.motor, c.ferramenta === "navegador_abrir").catch((e: unknown) => log("aviso", "navegador_retomar_queda_falhou", { agente_id: c.est.vista.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
      const recusa = await entrarNoContexto(c.est, c.motor, c.dono, c.plano, c.anonimaLivre);
      if (recusa) return recusaDoContexto(recusa);
      // XUM-89: a ref da leitura desta conversa, se outra leu no meio, vai traduzida ao daemon (ou recusada).
      if (c.ferramenta !== "navegador_ler") {
        try {
          c.motor = (await comRefsDoDaemon(c.est, c.motor, c.plano.pastaDoBot, c.ferramenta === "navegador_rodar_script" ? "todos" : [c.args])).motor;
        } catch (e) {
          if (ehFalhaNavegador(e)) { const f = saidaDaFalha(c.est, e); return resposta(f.conteudo, f.isError); }
          throw e;
        }
      }
      // O bot voltou a mexer depois de terminar (D3, 5): a vista volta ao vivo.
      if (c.est.vista.estado === "terminou") mudar(c.est, { estado: "ao_vivo", atividadeEm: agora() });
      if (AGEM_NO_ALVO.has(c.ferramenta) && alvoJaFalhou(c.est, c.args.alvo, c.plano.turnoId)) return resposta(ALVO_REPETIDO, true);
      try {
        if (c.ferramenta === "navegador_rodar_script") return await script(c, Array.isArray(c.args.passos) ? c.args.passos : []);
        const travadaAntes = c.est.abaTravada;
        const abaAntes = c.est.sessao.abaId;
        const desfecho = await passo(c, c.ferramenta, c.args);
        // Revisão do XUM-82: a ação num alvo que deu certo quebra a sequência de falhas.
        if (AGEM_NO_ALVO.has(c.ferramenta) && "saida" in desfecho && desfecho.saida.isError !== true) c.est.falhaDoAlvo = null;
        // XUM-69: reabriu com sucesso (abrir, trocar de aba, recarregar): a página na frente do bot está viva de novo.
        // Revisão: `navegador_abas` só reabre se a aba ativa mudou (listar, ou trocar para a mesma, deixa a morta na frente).
        const reabriu = REABREM_A_ABA.has(c.ferramenta) && (c.ferramenta !== "navegador_abas" || c.est.sessao.abaId !== abaAntes);
        if (travadaAntes && reabriu && "saida" in desfecho && desfecho.saida.isError !== true) c.est.abaTravada = null;
        if ("saida" in desfecho && desfecho.saida.isError !== true && CONFEREM_DESAFIO.has(c.ferramenta)) await conferirDesafio(c, desfecho.saida);
        return comoResultado(desfecho);
      } catch (e) {
        // XUM-68: a recusa da sonda (ou o lugar fora) chega antes do passo quando a primeira ferramenta não é abrir (a
        // leitura e a reconciliação da aba vêm primeiro): sem isto, a vista ficava em "ligando" e o Chrome contava na vaga.
        if (ehFalhaNavegador(e) && e.motivo === "indisponivel" && (c.est.vivo || c.est.vista.estado !== "erro")) { c.est.vivo = false; mudar(c.est, { estado: "erro", erro: { causa: e.detalhe, em: agora() } }); }
        // XUM-82: a máquina caiu no meio: espera ela voltar (uma vez por turno) e segue no Chrome que ficou.
        if (ehFalhaNavegador(e) && e.motivo === "indisponivel" && await reconectarDepoisDaQueda(c.est, c.plano.turnoId, c.escopo)) return resposta(RECONECTOU, true);
        if (ehFalhaNavegador(e) && e.motivo === "alvo_invalido" && AGEM_NO_ALVO.has(c.ferramenta) && contarFalhaDoAlvo(c.est, c.args.alvo, c.plano.turnoId) >= 2) {
          const f = instrucaoDaFalha(e);
          return resposta({ ...f, instrucao: ALVO_FALHOU_DUAS }, true);
        }
        if (ehFalhaNavegador(e)) { const f = saidaDaFalha(c.est, e); return resposta(f.conteudo, f.isError); }
        log("erro", "navegador_erro_inesperado", { ferramenta: c.ferramenta, erro: e instanceof Error ? e.name : "desconhecido" });
        return resposta({ erro: "acao_falhou", instrucao: "A ação falhou no navegador. Nada foi confirmado; leia a página de novo antes de repetir." }, true);
      }
    }));
  }


  return {
    /** NOD_NAVEGADOR_NO_SERVIDOR=1: o plano oferece as ferramentas (ADR-190, decisão 8). */
    /**
     * Sem argumentos (o plano): algum lugar pode rodar o navegador (`algumLugar`; padrão, o motor do nod). Com o lugar e o
     * escopo (a tela): aquele lugar tem motor agora.
     */
    disponivel: (lugar?: LugarNavegador, escopo?: Escopo) => (lugar && escopo ? o.motor(lugar, escopo) !== null : o.algumLugar?.() ?? o.motor({ tipo: "nod" }, { tenantId: "", pessoaId: "" }) !== null),
    /**
     * XUM-70: toda chamada do bot vira um evento `operacao` (a ferramenta, o lugar, o desfecho, a duração e a geração e a
     * aba de antes e de depois), com ou sem telemetria o resultado é o mesmo.
     */
    async chamar(escopo: Escopo, plano: PlanoTurno, nome: string, argumentos: unknown): Promise<ResultadoChamada> {
      if (!o.telemetria) return chamarNoPortao(escopo, plano, nome, argumentos);
      const comecou = agora();
      const antes = estadoDaPessoa(escopo, plano.agenteId);
      const sessaoAntes = { geracao: antes?.sessao.geracao ?? 0, aba: antes?.sessao.abaId ?? null };
      let r: ResultadoChamada | null = null;
      try {
        r = await chamarNoPortao(escopo, plano, nome, argumentos);
        return r;
      } finally {
        try {
          const ferramenta = nome === "navegador_usar" ? obj(argumentos).ferramenta : nome;
          medirOperacao(escopo, plano.agenteId, plano.turnoId, ferramenta, sessaoAntes, comecou, r ? desfechoDoResultado(r) : { desfecho: "erro", codigo: "outro" });
        } catch { /* nada da telemetria sai do finally por cima do resultado */ }
      }
    },
    /** A visão de diagnóstico da sessão do navegador do bot (XUM-70): o estado de agora e os últimos eventos, sem dado do site. */
    diagnostico(escopo: Escopo, agenteId: string): DiagnosticoNavegador {
      const est = estadoDaPessoa(escopo, agenteId);
      const guardado = o.telemetria?.diagnostico(agenteId) ?? { resumo: resumirTelemetria([]), eventos: [] };
      return {
        sessao: est ? { estado: est.vista.estado, controle: est.vista.controle, lugar: est.vista.lugar.tipo, vivo: est.vivo, geracao: est.sessao.geracao, aba: abaSegura(est.sessao.abaId), target: targetCurto(est.sessao.targetId), abas: est.vista.abas.length, refs: est.sessao.refs !== null } : null,
        ...guardado,
      };
    },
    /**
     * A ação aprovada roda como foi pedida (molde de `computadores.executarAprovado`): o turno ainda vale, a pessoa não
     * está no controle. O resultado espera o turno que pediu (`resultadoDaAcao`), cifrado e entregue uma vez.
     */
    async executarAprovado(p: Escopo & { agenteId: string; turnoId: string; acaoId: string; acao: string; lembrar?: boolean }): Promise<void> {
      const acao = JSON.parse(o.decifrar(p.acao)) as AcaoPendente;
      if (acao.agenteId !== p.agenteId || acao.turnoId !== p.turnoId || (acao.tipo !== "combinar" && !Object.hasOwn(FERRAMENTAS_NAVEGADOR, acao.ferramenta))) throw new ErroDeDominio("nao_permitido");
      const escopo = { tenantId: p.tenantId, pessoaId: p.pessoaId };
      // Revisão do XUM-70: a ação aprovada é a mesma chamada do bot rodando depois (o clique, o envio, o pagamento); o
      // desfecho dela (o prazo estourado, o efeito desconhecido) também vira `operacao`, a partir do resultado guardado.
      const comecou = agora();
      const antes = estadoDaPessoa(escopo, p.agenteId);
      const sessaoAntes = { geracao: antes?.sessao.geracao ?? 0, aba: antes?.sessao.abaId ?? null };
      let medido = false;
      const guardarResultado = (conteudo: unknown) => {
        const json = JSON.stringify(conteudo);
        if (resultados.size >= RESULTADOS_MAX) resultados.delete(resultados.keys().next().value!);
        resultados.set(p.acaoId, { pessoaId: p.pessoaId, cifrado: o.cifrar(json) });
        medido = true;
        if (o.telemetria) {
          try {
            const ferramenta = acao.tipo === "combinar" ? "navegador_combinar" : acao.ferramenta;
            medirOperacao(escopo, p.agenteId, p.turnoId, ferramenta, sessaoAntes, comecou, desfechoDoResultado({ ok: true, conteudo: json, ...(typeof obj(conteudo).erro === "string" ? { isError: true } : {}) }));
          } catch { /* telemetria quebrada nunca quebra o navegador */ }
        }
      };
      // QA XUM-70: a ação aprovada que sai sem resultado guardado (recusada porque a pessoa assumiu, o turno parado, um erro
      // inesperado) também vira `operacao`; antes ela sumia sem rastro, o caso "o clique sumiu" que a telemetria explica.
      const rodar = async (): Promise<void> => {
        const plano = await o.dentro(escopo, async (d) => {
          if (!await turnoPermitido(d, p.turnoId, p.agenteId, true)) throw new ErroDeDominio("nao_permitido");
          const t = await d.repos.turnos.buscar(p.turnoId);
          return { turnoId: p.turnoId, agenteId: p.agenteId, conversaId: t?.conversaId ?? "", ...(t?.trabalhoId ? { trabalhoId: t.trabalhoId } : {}) };
        });
        const devolverAoBot = () => {
          const e = estados.get(p.agenteId);
          if (e && e.escopo.pessoaId === p.pessoaId && e.escopo.tenantId === p.tenantId && e.vista.controle !== "pessoa") mudar(e, { controle: "bot", pedido: null });
        };
        // A1/A2 (ADR-177): dinheiro passa pelo Touch ID do Mac antes de qualquer efeito; recusado, nada roda.
        if (acao.touchId && o.mac) {
          const t = await o.mac.touchId(escopo, p.agenteId, acao.pergunta ?? "Confirmar o pagamento");
          if (t === "recusado") {
            guardarResultado({ erro: "touch_id_recusado", instrucao: "A pessoa não confirmou no Touch ID. Nada foi pago nem combinado; não tente de novo sem ela pedir." });
            devolverAoBot();
            throw new ErroDeDominio("nao_permitido", { cause: "touch_id_recusado" });
          }
        }
        if (acao.tipo === "combinar") {
          // A2: a resposta "Pode" grava o teto (ou o destino) do site; o bot segue sem perguntar de novo dentro dele.
          await o.dentro(escopo, async (d) => {
            const atual = await d.repos.navegadorPreferencias.liberacoes(p.agenteId);
            const nova = juntarLiberacoes(atual, { ...(acao.ateCentavos !== null ? { pagar: { host: acao.host, ateCentavos: acao.ateCentavos } } : {}), ...(acao.destino ? { enviar: { host: acao.host, destino: acao.destino } } : {}) });
            if (!(await d.repos.navegadorPreferencias.gravar(p.agenteId, { liberacoes: nova }, d.agora()))) throw new ErroDeDominio("nao_encontrado");
          });
          devolverAoBot();
          guardarResultado({ ok: true, combinado: { site: acao.host, ...(acao.ateCentavos !== null ? { ate_valor_centavos: acao.ateCentavos } : {}), ...(acao.destino ? { destino: acao.destino } : {}) }, instrucao: "Combinado. Dentro do teto (ou para este destino) você segue sem perguntar; valor acima ou destino diferente pergunta de novo." });
          return;
        }
        const est = estadoDe(escopo, p.agenteId);
        if (est.vista.controle === "pessoa") throw new ErroDeDominio("nao_permitido", { cause: "pessoa_no_controle" });
        // XUM-89: a ação aprovada roda na aba do contexto que a pediu (ADR-204): a troca de contexto a traz para frente, e
        // a conferência da aba abaixo recusa se ela não é mais a mesma. Nunca na aba de outra conversa.
        const dono = await o.dentro(escopo, (d) => donoDoTurno(d, est, plano));
        mudar(est, { controle: "bot", pedido: null });
        const motor = motorDe(est);
        const guardar = guardarResultado;
        if (!motor || !(await vaga(est))) {
          guardar({ erro: "indisponivel", instrucao: "O navegador não estava disponível quando a pessoa aprovou. Nada foi executado; peça de novo." });
          throw new ErroDeDominio("estado_invalido", { cause: "navegador indisponível" });
        }
        const c: Contexto = { escopo, plano, est, motor, modo: "total", liberacoes: SEM_LIBERACOES };
        const rodarAprovada = async (): Promise<void> => {
          try {
            const s = await comFerramenta(est, () => comPasso(c, acao.ferramenta, null, () => efeito(c, acao.ferramenta, acao.argumentos)));
            // O print aprovado não volta ao modelo (o turno não pediu para ver): só o texto.
            guardar(s.conteudo);
            if (s.isError) throw new ErroDeDominio("estado_invalido");
            // A3: "Não perguntar de novo para o Pedro" — só o destino que o servidor viu na página, nunca dinheiro.
            const lembrar = acao.lembrar;
            if (p.lembrar === true && lembrar) {
              await o.dentro(escopo, async (d) => {
                const atual = await d.repos.navegadorPreferencias.liberacoes(p.agenteId);
                await d.repos.navegadorPreferencias.gravar(p.agenteId, { liberacoes: juntarLiberacoes(atual, { enviar: lembrar }) }, d.agora());
              }).catch((e: unknown) => log("aviso", "navegador_lembrar_falhou", { agente_id: p.agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
            }
          } catch (e) {
            if (ehFalhaNavegador(e)) { guardar(saidaDaFalha(est, e).conteudo); throw new ErroDeDominio("estado_invalido", { cause: e.motivo }); }
            throw e;
          }
        };
        await naTrava(est, async () => {
          const recusa = await entrarNoContexto(est, motor, dono, plano);
          if (recusa) {
            guardar(recusa);
            throw new ErroDeDominio("estado_invalido", { cause: String(recusa.estado) });
          }
          // XUM-65 (revisão): uma janela do site abriu ou fechou enquanto a pessoa decidia e o alvo foi para outra aba; a
          // tecla, o pixel ou o seletor aprovados cairiam nela (só a referência `@eN` cai sozinha). Nada roda; o bot pede de novo.
          if (acao.abaId && est.sessao.abaId !== acao.abaId) {
            guardar({ erro: "aba_mudou", instrucao: "A aba do navegador mudou enquanto a pessoa decidia (uma janela do site abriu ou fechou). Nada foi executado. Leia a página (navegador_ler) e, se ainda fizer sentido, peça de novo." });
            devolverAoBot();
            throw new ErroDeDominio("estado_invalido", { cause: "aba_mudou" });
          }
          // XUM-89: outra conversa pode ter lido enquanto a pessoa decidia; a ref aprovada vai traduzida (ou não roda).
          try {
            c.motor = (await comRefsDoDaemon(est, motor, undefined, [acao.argumentos])).motor;
          } catch (e) {
            if (ehFalhaNavegador(e)) { guardar(saidaDaFalha(est, e).conteudo); throw new ErroDeDominio("estado_invalido", { cause: e.motivo }); }
            throw e;
          }
          await rodarAprovada();
        });
      };
      try {
        await rodar();
      } catch (e) {
        if (!medido && o.telemetria) {
          try {
            const ferramenta = acao.tipo === "combinar" ? "navegador_combinar" : acao.ferramenta;
            const negada = e instanceof ErroDeDominio && e.codigo === "nao_permitido";
            medirOperacao(escopo, p.agenteId, p.turnoId, ferramenta, sessaoAntes, comecou, negada ? { desfecho: "negada", codigo: e.cause === "pessoa_no_controle" ? "pessoa_no_controle" : null } : { desfecho: "erro", codigo: "outro" });
          } catch { /* telemetria quebrada nunca quebra o navegador */ }
        }
        throw e;
      }
    },
    /** O resultado da ação aprovada, uma vez, para o turno que a esperava; null se não há (ou é de outra pessoa). */
    resultadoDaAcao(escopo: Escopo, acaoId: string): string | null {
      const r = resultados.get(acaoId);
      if (!r || r.pessoaId !== escopo.pessoaId) return null;
      resultados.delete(acaoId);
      return o.decifrar(r.cifrado);
    },
    /** A vista de um bot (null = nunca usou o navegador desde que o servidor subiu). */
    vista(escopo: Escopo, agenteId: string): VistaNavegador | null {
      const e = estados.get(agenteId);
      return e && e.escopo.pessoaId === escopo.pessoaId && e.escopo.tenantId === escopo.tenantId ? e.vista : null;
    },
    /**
     * ADR-191 no navegador (ponto 02 dos cenários de 2026-11-22): a mensagem nova da pessoa dispensou estes pedidos (login,
     * código, ajuda). A vista solta o pedido e o navegador volta à Ada: o cartão vira linha, o painel deixa de dizer
     * "Precisa de você" e a barra lateral sai de "Aguardando você". Assumido à mão sem pedido, fica com a pessoa.
     */
    pedidosDispensados(escopo: Escopo, decisaoIds: readonly string[]): void {
      const ids = new Set(decisaoIds);
      for (const est of estados.values()) {
        if (est.escopo.pessoaId !== escopo.pessoaId || est.escopo.tenantId !== escopo.tenantId || !est.vista.pedido || !ids.has(est.vista.pedido.decisaoId)) continue;
        est.assumidoEm = null;
        est.entradaPessoaEm = null;
        est.turnoEsperando = null;
        limparCaptura(est);
        // Preserva o encerramento da vista utilizado pela dispensa ao seguir conversando.
        const terminou = est.vivo && est.vista.estado === "ao_vivo" && !est.gravacao;
        if (terminou) est.turnoId = null;
        mudar(est, { controle: "bot", pedido: null, devolveEm: null, atividadeEm: agora(), ...(terminou ? { estado: "terminou" as const, passo: est.ultimoPasso } : {}) });
        est.loginEmCurso = null;
        est.loginHost = null;
      }
    },
    /**
     * Ponto 10 dos cenários (2026-11-22): o turno que mexeu por último acabou (o frame turno.encerrado/interrompido). A vista
     * vai a "terminou" na hora, com o último passo: a aba e a tela cheia deixam de dizer "ao vivo" e "lendo…". Com pedido,
     * com a pessoa ou gravando, nada muda (como no varredor, marcarTerminados).
     */
    turnoAcabou(pessoaId: string, turnoId: string): void {
      for (const est of estados.values()) {
        if (est.escopo.pessoaId !== pessoaId) continue;
        est.turnosAtivos.delete(turnoId);
        // Revisão do PR #569: com outra conversa ou tarefa ainda trabalhando no Chrome, a vista segue ao vivo; o turno mais
        // recente dela vira o "que mexeu por último" (o varredor confere no banco se ele também já acabou).
        if (est.turnoId === turnoId && est.turnosAtivos.size > 0) { est.turnoId = [...est.turnosAtivos].at(-1)!; continue; }
        if (est.turnoId !== turnoId || !est.vivo || est.vista.estado !== "ao_vivo" || est.vista.controle !== "bot" || est.vista.pedido || est.gravacao) continue;
        est.turnoId = null;
        mudar(est, { estado: "terminou", passo: est.ultimoPasso });
      }
    },
    /** D4: assumir, devolver, pedir e resolver o controle. null = a transição não vale do estado atual. */
    controlar(escopo: Escopo, agenteId: string, op: OperacaoControle): VistaNavegador | null {
      const est = estadoDe(escopo, agenteId);
      const proximo = proximoControle(est.vista.controle, op);
      if (!proximo) return null;
      if (proximo !== "pessoa") descartarGravacao(est);
      mudar(est, { controle: proximo, ...(proximo === "bot" ? { pedido: null } : {}), atividadeEm: agora() });
      return est.vista;
    },
    /** L3: o nod pôs um segredo na página (cofre → campo); leitura, print e eval travam até a URL mudar. */
    marcarSegredo(escopo: Escopo, agenteId: string, url: string): void {
      const est = estadoDe(escopo, agenteId);
      travarSegredo(est, url);
    },
    /** A porta do WebSocket de quadros do Chrome do bot (a próxima etapa repassa à web); null sem Chrome vivo. */
    async portaDoStream(escopo: Escopo, agenteId: string): Promise<number | null> {
      const est = estados.get(agenteId);
      if (!est || !est.vivo || est.escopo.pessoaId !== escopo.pessoaId) return null;
      const motor = motorDe(est);
      if (!motor) return null;
      await reconciliarAbaAtiva(est, motor);
      return await motor.portaDoStream(sessao(agenteId));
    },
    /**
     * NOD-507 (revisão): o print da aba de agora, no tamanho da vista, para a vista ao vivo que reabriu o stream e não
     * recebeu quadro (o app do Mac até a rc.16 perde o que o agent-browser manda ao conectar). null sem Chrome vivo ou com
     * segredo na página (L3: o quadro não sai).
     */
    async quadroAgora(escopo: Escopo, agenteId: string): Promise<{ jpeg: string; w: number; h: number } | null> {
      const est = estados.get(agenteId);
      if (!est || !est.vivo || est.escopo.pessoaId !== escopo.pessoaId || est.escopo.tenantId !== escopo.tenantId) return null;
      if (!temChromeVivo(est.vista.estado) || est.vista.segredoNaPagina) return null;
      const motor = motorDe(est);
      if (!motor) return null;
      await reconciliarAbaAtiva(est, motor);
      const { jpeg } = await motor.print(sessao(agenteId));
      return { jpeg, w: est.vista.viewport.w, h: est.vista.viewport.h };
    },
    /** Desliga o Chrome do bot (excluir o bot, a pessoa pediu). */
    async desligar(escopo: Escopo, agenteId: string, o2: { apagarPerfil?: boolean } = {}): Promise<void> {
      const est = estados.get(agenteId);
      if (o2.apagarPerfil) {
        // O bot excluído: o perfil do lugar "nod" sai do disco mesmo sem estado na memória (o servidor reiniciou).
        if (est && est.escopo.pessoaId !== escopo.pessoaId) return;
        const motor = est ? motorDe(est) : motorDoLugar({ tipo: "nod" }, escopo);
        if (est?.vivo) await motor?.fechar(sessao(agenteId)).catch(() => undefined);
        if (est) { est.vivo = false; est.sessao.liberarDono(); mudar(est, { estado: "desligado", passo: null, abas: [] }); estados.delete(agenteId); }
        if (motor?.lugar.tipo === "nod") await motor.apagarPerfil?.(sessao(agenteId));
        return;
      }
      if (!est || est.escopo.pessoaId !== escopo.pessoaId) return;
      est.vivo = false;
      est.sessao.desligar();
      esquecerChromeFechado(est);
      await motorDe(est)?.fechar(sessao(agenteId));
      mudar(est, { estado: "desligado", passo: null, abas: [] });
    },
    /** Ponto 09 dos cenários (2026-11-22): o espaço do navegador do bot no disco do nod (null = noutro lugar ou sem perfil). */
    async espaco(escopo: Escopo, agenteId: string): Promise<number | null> {
      await conferirDona(escopo, agenteId);
      const motor = motorDoLugar({ tipo: "nod" }, escopo);
      return motor?.espaco ? motor.espaco(sessao(agenteId)) : null;
    },
    pausarOciosos,
    conferirDona,
    /**
     * XUM-58: GET /agentes/:id/navegador/arquivos/:aid. O recurso só abre para a dona do bot (a rota e o estado conferem),
     * dentro da validade, e é lido pelo motor do lugar onde foi baixado, em fatias. Fora disso: não existe (404).
     */
    async abrirArquivo(escopo: Escopo, agenteId: string, id: string): Promise<{ recurso: RecursoArquivoNavegador; lerFatia(inicio: number): Promise<FatiaRecurso> }> {
      await conferirDona(escopo, agenteId);
      const est = estados.get(agenteId);
      if (!est || est.escopo.pessoaId !== escopo.pessoaId || est.escopo.tenantId !== escopo.tenantId || !ehIdDeRecurso(id)) throw new ErroDeDominio("nao_encontrado");
      const reg = est.recursos.get(id);
      if (!reg || !recursoVale(reg.recurso, agora())) { est.recursos.delete(id); throw new ErroDeDominio("nao_encontrado"); }
      const motor = motorDoLugar(reg.onde, escopo);
      const ler = motor?.lerRecurso?.bind(motor);
      if (!ler) throw new ErroDeDominio("estado_invalido", { cause: "indisponivel" });
      return { recurso: reg.recurso, lerFatia: (inicio: number) => ler(sessao(agenteId), id, inicio) };
    },
    /** A vista de um bot, criada se ainda não existe (o canal ao vivo, depois de conferir a dona). */
    vistaDe: (escopo: Escopo, agenteId: string): VistaNavegador => estadoDe(escopo, agenteId).vista,
    /**
     * POST /agentes/:id/navegador (D3, D4). devolver e resolver fecham o pedido aberto (login, ajuda) e retomam o turno
     * que esperava; com uma aprovação aberta, o controle volta a esperar por ela (a aprovação se responde pelos botões).
     * Devolver no meio de uma gravação a descarta (com Desfazer por 10 s).
     */
    async operar(escopo: Escopo, agenteId: string, op: OperacaoNavegador): Promise<VistaNavegador> {
      await conferirDona(escopo, agenteId);
      const est = estadoDe(escopo, agenteId);
      if (op === "assumir") {
        if (!proximoControle(est.vista.controle, "assumir")) throw new ErroDeDominio("estado_invalido", { cause: "ja_com_voce" });
        // Prova real (2026-11-20): assumir depois de o bot terminar deixava a vista em "terminou", e a pessoa mexia na
        // página com o quadro esmaecido (opacidade .55). Com ela no controle a imagem é ao vivo.
        est.assumidoEm = agora();
        est.entradaPessoaEm = agora();
        mudar(est, { controle: "pessoa", atividadeEm: agora(), ...(est.vista.estado === "terminou" ? { estado: "ao_vivo" as const } : {}) });
        return est.vista;
      }
      if (op === "devolver" || op === "resolver") {
        if (!proximoControle(est.vista.controle, op)) throw new ErroDeDominio("estado_invalido", { cause: "sem_controle" });
        descartarGravacao(est);
        const pedido = est.vista.pedido;
        if (pedido?.tipo === "aprovacao") {
          const aberta = await o.dentro(escopo, async (d) => {
            const decisao = await d.repos.decisoes.buscar(pedido.decisaoId);
            return decisao !== null && (decisao.estado === "pendente" || decisao.estado === "reaberta");
          });
          if (aberta) { mudar(est, { controle: "precisa_de_voce", atividadeEm: agora() }); return est.vista; }
        }
        if (pedido && pedido.tipo !== "aprovacao") await pedidoAberto(escopo, est, pedido.decisaoId, ["login", "ajuda", "combinar"]);
        const esperando = soltarDaPessoa(est);
        if (pedido && pedido.tipo !== "aprovacao") await (o.retomarPedido ?? retomarDoPedido)(escopo, pedido.decisaoId, RETOMADA[op]);
        else if (!pedido && esperando) await retomarDevolvido(escopo, esperando, false);
        return est.vista;
      }
      if (op === "ligar" || op === "retomar") {
        let lugar = await o.dentro(escopo, (d) => decidirLugar(d, est));
        // NOD-502: o aparelho só reconectando: espera ele voltar (fora de transação) antes de dizer "não deu" à pessoa.
        if (lugar.tipo === "espera" && lugar.motivo === "aparelho_reconectando" && o.aguardarAparelho) {
          await aguardarReconexao(escopo, agenteId);
          lugar = await o.dentro(escopo, (d) => decidirLugar(d, est));
        }
        if (lugar.tipo === "espera") throw new ErroDeDominio("estado_invalido", { cause: lugar.motivo });
        await ligar(est);
        return est.vista;
      }
      if (op === "focar") {
        // NOD-507: o "Tentar de novo" da imagem que não chegou. Assistindo o bot trabalhar, só o quadro novo: trocar de aba
        // no meio de um passo dele podia levá-lo à aba errada. Com a pessoa (ou o bot já parado), a aba ativa vem para frente.
        const motor = exigirVivo(est);
        if (est.vista.controle !== "bot" || est.vista.estado === "terminou") await focarAbaAtiva(est, motor);
        renovarVista(est);
        return est.vista;
      }
      if (op === "encerrar") {
        descartarGravacao(est);
        est.vivo = false;
        est.sessao.desligar();
        esquecerChromeFechado(est);
        est.sessao.liberarDono();
        est.abasGuardadas = [];
        await motorDe(est)?.fechar(sessao(agenteId));
        est.assumidoEm = null; est.entradaPessoaEm = null; est.turnoEsperando = null;
        // XUM-66: encerrar acaba a aba anônima; o próximo Chrome nasce no perfil padrão (o do bot).
        mudar(est, { estado: "desligado", passo: null, abas: [], devolveEm: null, perfil: "persistente", controle: est.vista.controle === "pessoa" ? "bot" : est.vista.controle });
        return est.vista;
      }
      // Recarregar vale assistindo (D1c: "Recarregar e copiar funcionam assistindo, sem assumir"); voltar é da barra no
      // controle (D2 B). A leitura do bot cai nos dois: a referência velha ouve "leia de novo".
      const motor = op === "recarregar" ? exigirVivo(est) : exigirPessoa(est);
      marcarEntrada(est);
      await motor.historico(sessao(agenteId), op === "voltar" ? "voltar" : "recarregar").catch((e: unknown) => { throw ehFalhaNavegador(e) ? new ErroDeDominio("estado_invalido", { cause: "acao_falhou" }) : e; });
      est.sessao.invalidar();
      return est.vista;
    },
    /** POST /agentes/:id/navegador/endereco: a pessoa no controle digita na barra (a mesma validação do portão). */
    async irPara(escopo: Escopo, agenteId: string, url: string): Promise<VistaNavegador> {
      await conferirDona(escopo, agenteId);
      const est = estadoDe(escopo, agenteId);
      if (!enderecoPermitido(url)) throw new ErroDeDominio("entrada_invalida", { cause: "endereco_recusado" });
      const motor = exigirPessoa(est);
      marcarEntrada(est);
      const aberta = await motor.abrir(sessao(agenteId), url).catch((e: unknown) => { throw ehFalhaNavegador(e) ? new ErroDeDominio("estado_invalido", { cause: "acao_falhou" }) : e; });
      const abas = await motor.abas(sessao(agenteId));
      // XUM-65 (revisão): o endereço que a pessoa digitou vale mais que uma volta pendente à aba de origem.
      notarJanelas(est, abas);
      est.janelas = voltaFeita(est.janelas);
      const ativaEncontrada = abas.find((a) => a.ativa) ?? null;
      est.sessao.confirmar(ativaEncontrada && aberta.targetId ? { ...ativaEncontrada, targetId: aberta.targetId } : ativaEncontrada, aberta.url);
      aplicarAbas(est, abas, true);
      mudar(est, { atividadeEm: agora() });
      return est.vista;
    },
    /** POST /agentes/:id/navegador/aba: a pessoa no controle troca de aba (o id da vista, `t1`). */
    async trocarAba(escopo: Escopo, agenteId: string, aba: string): Promise<VistaNavegador> {
      await conferirDona(escopo, agenteId);
      const est = estadoDe(escopo, agenteId);
      if (!TAB_ID.test(aba)) throw new ErroDeDominio("entrada_invalida", { cause: "aba" });
      const motor = exigirPessoa(est);
      marcarEntrada(est);
      // XUM-89: a troca da pessoa espera a operação em curso (de qualquer conversa) e traz à frente o contexto dono da aba.
      return naTrava(est, async () => {
        const abas = await motor.abas(sessao(agenteId));
        if (!abas.some((a) => a.id === aba)) throw new ErroDeDominio("nao_encontrado", { cause: "aba" });
        await motor.abaTrocar(sessao(agenteId), aba);
        est.janelas = voltaFeita(est.janelas);
        const dono = est.sessao.donoGuardadoDaAba(aba);
        if (dono) est.sessao.vincular(dono, agora(), { extras: extrasDe(est) });
        const novas = await motor.abas(sessao(agenteId));
        const ativa = novas.find((a) => a.ativa) ?? novas.find((a) => a.id === aba) ?? null;
        est.sessao.confirmar(ativa, ativa?.url ?? "");
        aplicarAbas(est, novas, true);
        renovarVista(est);
        return est.vista;
      });
    },
    /**
     * POST /agentes/:id/navegador/ensinar (T). Começar só com a pessoa no controle; salvar grava a tarefa e manda, em nome
     * dela, "Ensinei: <nome>." com `passos-gravados (N passos).txt` na conversa do bot (o turno normal do bot vem dessa mensagem).
     */
    async ensinar(escopo: Escopo, agenteId: string, op: OperacaoEnsinar, nome?: string): Promise<{ vista: VistaNavegador; tarefa?: TarefaEnsinada }> {
      await conferirDona(escopo, agenteId);
      const est = estadoDe(escopo, agenteId);
      if (op === "comecar") {
        if (est.vista.controle !== "pessoa") throw new ErroDeDominio("estado_invalido", { cause: "assuma_primeiro" });
        if (!est.gravacao) {
          est.gravacao = novaGravacao(agora());
          est.parou = null;
          est.campo = null;
          est.descartada = null;
          mudar(est, { gravacao: vistaDaGravacao(est), descarte: null });
          if (/^https?:/i.test(est.sessao.url)) registrar(est, { tipo: "abriu", url: est.sessao.url });
        }
        return { vista: est.vista };
      }
      if (op === "descartar") {
        if (!est.gravacao) throw new ErroDeDominio("estado_invalido", { cause: "sem_gravacao" });
        descartarGravacao(est);
        return { vista: est.vista };
      }
      if (op === "desfazer_descarte") {
        if (!est.descartada || est.descartada.ate < agora()) throw new ErroDeDominio("estado_invalido", { cause: "sem_descarte" });
        est.gravacao = est.descartada.gravacao;
        est.descartada = null;
        mudar(est, { gravacao: vistaDaGravacao(est), descarte: null });
        return { vista: est.vista };
      }
      // salvar
      const g = est.gravacao;
      if (!g || g.eventos.length === 0) throw new ErroDeDominio("estado_invalido", { cause: "sem_passos" });
      const nomeFinal = (nome?.replace(/\s+/g, " ").trim() || nomeSugerido(g)).slice(0, 120);
      const tarefa = await o.dentro(escopo, async (d) => {
        const t = await d.repos.navegadorTarefas.criar({ agenteId, nome: nomeFinal, passos: passosDaGravacao(g) });
        if (!t) throw new ErroDeDominio("nao_encontrado");
        const mandar = o.mandarMensagem ?? ((dd: Deps, m: MensagemDaPessoa) => mandarMensagemPadrao(dd, { ...m, ...(o.executor ? { executor: o.executor() } : {}) }));
        await mandar(d, { agenteId, texto: mensagemDoEnsinado(nomeFinal), arquivo: { nome: nomeDoArquivoDosPassos(g), conteudo: arquivoDosPassos(nomeFinal, g) } });
        return t;
      });
      est.gravacao = null;
      est.parou = null;
      est.campo = null;
      mudar(est, { gravacao: null });
      return { vista: est.vista, tarefa };
    },
    /**
     * POST /agentes/:id/navegador/login (L1, L2). Cofre do nod: o servidor decifra e preenche na hora. 1Password/Bitwarden:
     * o app do Mac lê (o 1Password pede o Touch ID sozinho) e preenche lá, se o navegador roda nele, ou devolve ao
     * servidor, que preenche; a resposta já volta com "Confirme no seu Mac" e o preenchimento segue em segundo plano.
     * "chrome": os cookies do site no Chrome da pessoa (o macOS pede o Keychain). "eu_mesmo": o controle vai para ela.
     * A página tem de estar no mesmo site de quando o cartão foi montado.
     */
    async escolherLogin(escopo: Escopo, agenteId: string, decisaoId: string, escolha: EscolhaLoginNavegador): Promise<{ vista: VistaNavegador; aviso: string | null }> {
      await conferirDona(escopo, agenteId);
      const est = estadoDe(escopo, agenteId);
      const pedido = await pedidoAberto(escopo, est, decisaoId, ["login"] as const);
      if (est.loginEmCurso) throw new ErroDeDominio("estado_invalido", { cause: "login_em_curso" });
      if (escolha === "eu_mesmo") {
        // Bug de 02/12: a pessoa entra na página do login, nunca num Chrome em branco. Antes da captura, que guarda a URL
        // de quando começou (a oferta de guardar vem quando a página muda depois da senha).
        const motor = motorDe(est);
        if (motor && est.vivo) {
          est.cutucadoEm = agora();
          await garantirPaginaDoLogin(est, motor).catch((e: unknown) => log("aviso", "navegador_login_reabrir_falhou", { agente_id: agenteId, erro: e instanceof Error ? e.name : "desconhecido" }));
        } else if (est.loginUrl && !est.abasGuardadas.includes(est.loginUrl)) est.abasGuardadas = [est.loginUrl, ...est.abasGuardadas].slice(0, ABAS_GUARDADAS_MAX);
        comecarCaptura(est, est.loginHost ?? hostDoSite(pedido.site));
        mudar(est, { controle: "pessoa", pedido: { ...pedido, etapa: "eu_mesmo", erro: null }, atividadeEm: agora() });
        return { vista: est.vista, aviso: null };
      }
      const { motor, url } = await motorAberto(est);
      const conferir = async () => { await pedidoAberto(escopo, est, decisaoId, ["login"]); };
      await conferir();
      const host = hostDe(url);
      if (!est.loginHost || !host || !itemCasaComHost(host, est.loginHost)) { erroNoLogin(est, decisaoId, "site_mudou"); throw new ErroDeDominio("estado_invalido", { cause: "site_mudou" }); }
      const s = sessao(agenteId);
      if (escolha !== "chrome" && escolha.fonte === "nod") {
        const item = await o.dentro(escopo, (d) => d.repos.cofreLogins.paraPreencher(escolha.ref));
        await conferir();
        const noCartao = (x: OpcaoLogin) => x.fonte === "nod" && x.ref === escolha.ref;
        if (!item && pedido.opcoes.some(noCartao)) {
          // QA-203: o login saiu do cofre (apagado na tela Cofre, noutra aba) depois que o cartão montou as opções. O cartão
          // perde a opção que sumiu e diz por quê, em vez de um "não encontrado" solto que se repete a cada clique.
          mudar(est, { pedido: { ...pedido, opcoes: pedido.opcoes.filter((x) => !noCartao(x)), etapa: "escolher", erro: ERRO_LOGIN.login_saiu! } });
          throw new ErroDeDominio("estado_invalido", { cause: "login_saiu" });
        }
        if (!item || !itemCasaComHost(item.site, host)) throw new ErroDeDominio("nao_encontrado", { cause: "login" });
        let r: { usuario: boolean; senha: boolean };
        const desfazer = travarAntesDePreencher(est, url);
        try {
          r = await preencherLogin(motor, s, { usuario: item.usuario, senha: o.decifrar(item.senhaCifrada) }, conferir);
        } catch (e) {
          if (!ehFalhaNavegador(e)) throw e;
          erroNoLogin(est, decisaoId, e.motivo);
          throw new ErroDeDominio("estado_invalido", { cause: "nao_preencheu" });
        }
        await depoisDePreencher(est, decisaoId, url, r, desfazer);
        return { vista: est.vista, aviso: null };
      }
      // XUM-82 (P1): Google e Workspace não aceitam a sessão copiada; nada é lido do Chrome, a pessoa entra uma vez.
      if (escolha === "chrome" && sessaoPresaAoAparelho(host)) {
        await loginPassaParaPessoa(est, decisaoId, SESSAO_PRESA(siteLegivel(host)));
        return { vista: est.vista, aviso: null };
      }
      const mac = o.mac;
      const macId = mac?.maquina(escopo) ?? null;
      if (!mac || !macId) { erroNoLogin(est, decisaoId, "indisponivel"); throw new ErroDeDominio("estado_invalido", { cause: "precisa_do_mac" }); }
      // O navegador roda neste mesmo Mac: o segredo e os cookies não saem dele.
      // XUM-66: na aba anônima, o cofre e os cookies vão pelo servidor para a sessão dela; o atalho do Mac preencheria
      // a sessão do perfil guardado.
      const noMac = est.vista.perfil !== "anonima" && est.vista.lugar.tipo === "mac" && o.maquinaDoLugar?.(est.vista.lugar, escopo) === macId;
      mudar(est, { pedido: { ...pedido, etapa: "confirme_no_mac", erro: null } });
      const tentativa = (async () => {
        let desfazer: (() => void) | undefined;
        try {
          if (escolha === "chrome") {
            let n = 0;
            if (noMac) n = Number(await mac.cookies(escopo, agenteId, host, true));
            else {
              const cookies = await mac.cookies(escopo, agenteId, host, false);
              await conferir();
              if (typeof cookies !== "number" && cookies.length) {
                await reconciliarAbaAtiva(est, motor).catch(() => null);
                await motor.definirCookies(s, cookies);
                await conferir();
                await motor.historico(s, "recarregar");
                await reconciliarAbaAtiva(est, motor).catch(() => null);
                n = cookies.length;
              }
            }
            if (!n) { erroNoLogin(est, decisaoId, "sem_cookies"); return; }
            est.sessao.invalidar();
            // XUM-82: gravar cookies não é entrar. Só a página depois do recarregar diz se o login valeu.
            const conferido = await conferirLoginNaPagina(est, motor, host);
            await conferir();
            if (conferido === "pede_login") { await loginPassaParaPessoa(est, decisaoId, CHROME_NAO_BASTOU(siteLegivel(host))); return; }
            await fecharPedido(est, decisaoId, conferido === "entrou" ? DO_CHROME(siteLegivel(host), n) : DO_CHROME_SEM_CONFIRMAR(siteLegivel(host), n));
            return;
          }
          const fonte = escolha.fonte === "1password" ? "1password" : "bitwarden";
          // QA do XUM-69: a trava entra quando o segredo está para tocar a página, não durante a confirmação no Mac (a vista
          // da pessoa apagava enquanto ela confirmava). No navegador do servidor, depois de o Mac entregar; no do Mac, ele lê
          // e digita de uma vez, então antes. A recusa no cofre vem antes de qualquer digitação: aí a trava sai.
          let r: { usuario: boolean; senha: boolean };
          if (noMac) {
            desfazer = travarAntesDePreencher(est, url);
            r = await mac.preencher(escopo, agenteId, fonte, escolha.ref, host);
          } else {
            const cred = await mac.ler(escopo, agenteId, fonte, escolha.ref, host);
            desfazer = travarAntesDePreencher(est, url);
            r = await preencherLogin(motor, s, cred, conferir);
          }
          await depoisDePreencher(est, decisaoId, url, r, desfazer);
        } catch (e) {
          if (ehFalhaNavegador(e) && e.motivo === "recusado") desfazer?.();
          // A máquina ligada diz o que fazer com o Chrome (instalar a extensão, fechar o Chrome): a frase vai ao cartão.
          const daMaquina = escolha === "chrome" && ehFalhaNavegador(e) && e.motivo === "indisponivel" && mac.maquina(escopo) ? fraseDaMaquina(e.detalhe) : undefined;
          erroNoLogin(est, decisaoId, ehFalhaNavegador(e) ? e.motivo : "acao_falhou", daMaquina);
          if (!ehFalhaNavegador(e)) log("aviso", "navegador_login_falhou", { agente_id: agenteId, erro: e instanceof Error ? e.name : "desconhecido" });
        }
      })();
      est.loginEmCurso = tentativa;
      void tentativa.finally(() => { if (est.loginEmCurso === tentativa) est.loginEmCurso = null; });
      return { vista: est.vista, aviso: textos(escopo).confirmeNoAparelho };
    },
    /**
     * POST /agentes/:id/navegador/trazer-do-chrome (2026-11-23, o ⋯ e a recusa do Google): a sessão de um site do Chrome da
     * pessoa para o navegador do bot, sem pedido de login aberto. O site é o pedido, o de origem da recusa do Google ou o da
     * aba. Na recusa, o navegador volta ao site; senão, recarrega. Um pedido de login ou de ajuda aberto fecha com a frase do
     * Chrome e o bot segue. A espera é a do aparelho (o macOS pede o Keychain); a resposta diz o que aconteceu, em uma frase.
     */
    async trazerDoChrome(escopo: Escopo, agenteId: string, site?: string): Promise<{ vista: VistaNavegador; trazidos: number; aviso: string }> {
      await conferirDona(escopo, agenteId);
      const est = estadoDe(escopo, agenteId);
      if (est.loginEmCurso) throw new ErroDeDominio("estado_invalido", { cause: "login_em_curso" });
      const { motor, url } = await motorAberto(est);
      const recusa = est.vista.googleRecusou ?? null;
      const host = site ? hostDoSite(site) : recusa?.site ? hostDoSite(recusa.site) : /^https?:/iu.test(url) ? hostDe(url) : "";
      if (!host) throw new ErroDeDominio("estado_invalido", { cause: "sem_site" });
      // XUM-82 (P1): a sessão do Google não sai do Chrome de origem; com o pedido de login aberto, a pessoa entra uma vez.
      if (sessaoPresaAoAparelho(host)) {
        const p = est.vista.pedido;
        if (p?.tipo === "login") await loginPassaParaPessoa(est, p.decisaoId, SESSAO_PRESA(siteLegivel(host)));
        return { vista: est.vista, trazidos: 0, aviso: SESSAO_PRESA(siteLegivel(host)) };
      }
      const mac = o.mac;
      const macId = mac?.maquina(escopo) ?? null;
      if (!mac || !macId) throw new ErroDeDominio("estado_invalido", { cause: "precisa_do_mac" });
      const noMac = est.vista.perfil !== "anonima" && est.vista.lugar.tipo === "mac" && o.maquinaDoLugar?.(est.vista.lugar, escopo) === macId;
      const s = sessao(agenteId);
      const nome = siteLegivel(host);
      const depoisDeTrazer = async (n: number): Promise<{ vista: VistaNavegador; trazidos: number; aviso: string }> => {
        // Na recusa do Google (ou noutro site), a página de agora não é do site: o navegador vai a ele, já com a sessão.
        if (!itemCasaComHost(hostDe(url), host)) await motor.abrir(s, `https://${host}/`, false).catch(() => undefined);
        else await motor.historico(s, "recarregar").catch(() => undefined);
        await reconciliarAbaAtiva(est, motor).catch(() => null);
        est.sessao.invalidar();
        await atualizarAbasDe(est, motor);
        // XUM-82: o aviso e o pedido só dizem "entrou" depois de a página mostrar a sessão.
        const conferido = await conferirLoginNaPagina(est, motor, host);
        const p = est.vista.pedido;
        if (conferido === "pede_login") {
          if (p?.tipo === "login") await loginPassaParaPessoa(est, p.decisaoId, CHROME_NAO_BASTOU(nome));
          return { vista: est.vista, trazidos: n, aviso: CHROME_NAO_BASTOU(nome) };
        }
        if (p && (p.tipo === "login" || p.tipo === "ajuda")) await fecharPedido(est, p.decisaoId, conferido === "entrou" ? DO_CHROME(nome, n) : DO_CHROME_SEM_CONFIRMAR(nome, n)).catch(() => undefined);
        return { vista: est.vista, trazidos: n, aviso: conferido === "entrou" ? TROUXE_DO_CHROME(nome) : COOKIES_APLICADOS(nome) };
      };
      // Revisão do XUM-82: a trava cobre o fluxo inteiro (cookies, recarregar, conferir e passar à pessoa). Antes ela saía
      // logo depois dos cookies, e uma segunda puxada (ou "Entrar eu mesmo") corria no meio da conferência do login.
      const fluxo = (async (): Promise<{ vista: VistaNavegador; trazidos: number; aviso: string }> => {
        let n = 0;
        try {
          if (noMac) n = Number(await mac.cookies(escopo, agenteId, host, true));
          else {
            const cookies = await mac.cookies(escopo, agenteId, host, false);
            if (typeof cookies !== "number" && cookies.length) { await reconciliarAbaAtiva(est, motor).catch(() => null); await motor.definirCookies(s, cookies); n = cookies.length; }
          }
        } catch (e) {
          if (!ehFalhaNavegador(e)) throw e;
          const frase = e.motivo === "indisponivel" && mac.maquina(escopo) ? fraseDaMaquina(e.detalhe) : undefined;
          return { vista: est.vista, trazidos: 0, aviso: frase ?? (e.motivo === "indisponivel" ? textos(escopo).aparelhoDesligado : ERRO_LOGIN[e.motivo] ?? ERRO_LOGIN.acao_falhou!) };
        }
        if (!n) return { vista: est.vista, trazidos: 0, aviso: CHROME_SEM_SESSAO(nome) };
        return depoisDeTrazer(n);
      })();
      const trava = fluxo.then(() => undefined, () => undefined);
      est.loginEmCurso = trava;
      try { return await fluxo; }
      finally { if (est.loginEmCurso === trava) est.loginEmCurso = null; }
    },
    /** Só testes: espera o preenchimento em segundo plano (L2) terminar. */
    esperarLogin: async (agenteId: string): Promise<void> => { await estados.get(agenteId)?.loginEmCurso; },
    /**
     * POST /agentes/:id/navegador/codigo (L4): o código vai do campo privado do cartão direto para o campo de código da
     * página (ou o focado), como digitação pelo relay; nunca para a conversa, a trilha, o log ou o bot. O pedido fecha com
     * "Código enviado" e o bot segue.
     */
    async enviarCodigo(escopo: Escopo, agenteId: string, decisaoId: string, codigo: string): Promise<VistaNavegador> {
      await conferirDona(escopo, agenteId);
      if (!codigoValido(codigo)) throw new ErroDeDominio("entrada_invalida", { cause: "codigo" });
      const est = estadoDe(escopo, agenteId);
      const pedido = await pedidoAberto(escopo, est, decisaoId, ["ajuda", "login"] as const);
      // XUM-60: só o segundo fator aceita código. Um CAPTCHA, diálogo ou permissão aberto não vira digitação na página.
      if (pedido.tipo === "ajuda" && pedido.desafio.tipo !== "dois_fatores") throw new ErroDeDominio("estado_invalido", { cause: "nao_e_codigo" });
      const { motor, url } = await motorAberto(est);
      // XUM-69: trava antes de digitar (os quadros do meio da digitação mostravam o código). Se a digitação falhar, a trava
      // fica: parte do código pode estar no campo, e ela sai sozinha quando a página muda.
      travarSegredo(est, url);
      try {
        await inserirCodigo(motor, sessao(agenteId), codigo);
      } catch (e) {
        if (!ehFalhaNavegador(e)) throw e;
        throw new ErroDeDominio("estado_invalido", { cause: "nao_preencheu" });
      }
      await fecharPedido(est, decisaoId, CODIGO_ENVIADO);
      return est.vista;
    },
    /**
     * POST /agentes/:id/navegador/guardar-login (L5): guarda (cofre do nod cifrado; 1Password ou Bitwarden pelo app do Mac)
     * ou descarta o login que a pessoa digitou. Nos dois casos o texto sai da memória.
     */
    async guardarLogin(escopo: Escopo, agenteId: string, guardar: boolean, destino: FonteCofre): Promise<VistaNavegador> {
      await conferirDona(escopo, agenteId);
      const est = estadoDe(escopo, agenteId);
      const c = capturaViva(est);
      const oferta = est.vista.ofertaGuardar;
      const senhaCifrada = c?.senha;
      if (!c || !senhaCifrada || !oferta) throw new ErroDeDominio("estado_invalido", { cause: "sem_oferta" });
      if (!guardar) { limparCaptura(est); return est.vista; }
      if (!oferta.destinos.includes(destino)) throw new ErroDeDominio("estado_invalido", { cause: destino === "nod" ? "sem_oferta" : "precisa_do_mac" });
      const usuario = c.usuario ? o.decifrar(c.usuario) : "";
      const site = c.host.replace(/^www\./, "");
      if (destino === "nod") {
        // A senha já está cifrada com a chave do servidor (a mesma do cofre): vai ao banco sem voltar a texto.
        await o.dentro(escopo, (d) => d.repos.cofreLogins.criar({ site, usuario, senhaCifrada }));
      } else {
        const mac = o.mac;
        if (!mac?.maquina(escopo)) throw new ErroDeDominio("estado_invalido", { cause: "precisa_do_mac" });
        await mac.guardar(escopo, agenteId, destino, site, usuario, o.decifrar(senhaCifrada)).catch((e: unknown) => { throw ehFalhaNavegador(e) ? new ErroDeDominio("estado_invalido", { cause: "nao_guardou" }) : e; });
      }
      limparCaptura(est);
      return est.vista;
    },
    /**
     * A área da vista de quem assiste (o `{t:"tamanho"}` do canal ao vivo, emenda de 2026-11-20 da ADR-190): o Chrome do
     * bot passa a `viewportDeQuemAssiste`. Sem Chrome vivo, fica guardado para quando ele ligar; sem ninguém assistindo, o
     * último fica.
     */
    tamanho(escopo: Escopo, agenteId: string, area: { w: number; h: number }): void {
      let est: Estado;
      try { est = estadoDe(escopo, agenteId); } catch { return; }
      est.tamanho.pedido = viewportDeQuemAssiste(area);
      void aplicarTamanho(est);
    },
    /** Só testes: espera a troca de tamanho em curso. */
    esperarTamanho: async (agenteId: string): Promise<void> => { for (let i = 0; i < 50 && estados.get(agenteId)?.tamanho.mudando; i++) await new Promise((r) => setTimeout(r, 2)); },
    /** O stream ao vivo do Chrome mandou abas ou o tamanho da tela (só para quem já tem estado: a dona assistindo). */
    doStream(escopo: Escopo, agenteId: string, m: { abas?: readonly AbaMotor[]; viewport?: { w: number; h: number } }): void {
      const est = estados.get(agenteId);
      if (!est || est.escopo.pessoaId !== escopo.pessoaId || est.escopo.tenantId !== escopo.tenantId || !est.vivo) return;
      if (m.abas) {
        // XUM-65: a janela do site que abriu ou fechou (a pessoa clicou no login) leva o stream junto; com uma ferramenta do
        // bot no meio, a troca espera ela acabar (`comFerramenta`). XUM-67: a aba que dorme aparece como o zelador a
        // guardou; a ativa que dorme acorda pela lista do motor.
        const z = zelador.sobrepor(agenteId, m.abas);
        if (aplicarAbas(est, z.abas)) seguirJanela(est);
        const motor = z.acordar ? motorDe(est) : null;
        if (motor) void atualizarAbasDe(est, motor);
      }
      // medido em 2026-12-02 (agent-browser 0.43.0): status continua em 1280×720 após set viewport.
      // O tamanho confirmado pelo motor é a autoridade até o próximo boot, que limpa aplicado.
      const viewport = est.tamanho.aplicado ?? m.viewport;
      if (viewport && (viewport.w !== est.vista.viewport.w || viewport.h !== est.vista.viewport.h)) mudar(est, { viewport });
    },
    /**
     * Antes de repassar uma entrada da pessoa ao Chrome (T): gravando, o clique vira "Clicou em …" (o elemento no ponto,
     * descrito ANTES do clique, que pode trocar de página) e a digitação vira "Preencheu <rótulo>" (nunca o texto).
     */
    async antesDaEntrada(escopo: Escopo, agenteId: string, e: EntradaNavegador): Promise<void> {
      const est = estados.get(agenteId);
      if (!est || est.vista.controle !== "pessoa" || est.escopo.pessoaId !== escopo.pessoaId) return;
      marcarEntrada(est);
      // XUM-67 (revisão): a digitação da pessoa não passa pelo motor; a aba da frente não descarrega até a URL mudar.
      if (e.t === "tecla") zelador.marcarTexto(agenteId);
      const captura = capturaViva(est);
      const capturando = captura !== null && !captura.ofertada ? captura : null;
      if (!est.gravacao && !capturando) return;
      const motor = motorDe(est);
      if (!motor) return;
      const s = sessao(agenteId);
      if (e.t === "mouse") {
        if (e.evento !== "mousePressed") return;
        const el = await motor.descreverElemento(s, { x: e.x, y: e.y }).catch(() => null);
        if (capturando) capturando.campo = campoDoLogin(el);
        if (!est.gravacao) return;
        if (el?.editavel) { est.campo = campoDoElemento(el, campoEhSecreto); return; }
        est.campo = null;
        const clique = eventoDoClique(el);
        if (clique) registrar(est, clique);
        return;
      }
      if (e.t !== "tecla") return;
      if (e.evento === "keyDown" && e.tecla === "Enter") { if (est.gravacao) registrar(est, { tipo: "tecla", tecla: "Enter" }); return; }
      if (e.evento === "keyDown" && e.tecla === "Tab") { est.campo = null; if (capturando) capturando.campo = null; return; }
      // L5: a tecla no campo de usuário ou de senha do login dela (o campo focado, se o clique não disse qual).
      if (capturando && e.evento !== "keyUp") {
        if (!capturando.campo) capturando.campo = campoDoLogin(await motor.descreverElemento(s, null).catch(() => null));
        if (capturando.campo) capturar(est, capturando.campo, e);
      }
      if (!est.gravacao || !entradaDigita(e)) return;
      if (!est.campo) {
        const el = await motor.descreverElemento(s, null).catch(() => null);
        if (!el?.editavel) return;
        est.campo = campoDoElemento(el, campoEhSecreto);
      }
      registrar(est, { tipo: "digitou", campo: est.campo.campo, protegido: est.campo.protegido });
    },
    /** Quantos Chromes vivos no servidor (o limite NOD_NAVEGADORES_MAX). */
    vivos: () => [...estados.values()].filter((e) => e.vivo).length,
  };
}
export type Navegadores = ReturnType<typeof criarNavegadores>;
