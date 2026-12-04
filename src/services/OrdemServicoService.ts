export interface CriarOSDTO {
  imovelId: string;
  especialidadeCodigo: 'ELETRICA' | 'HIDRAULICA' | 'CIVIL' | 'CLIMATIZACAO';
  subcategoriaId: string;
  ativoId?: string;
  solicitanteId: string;
  tecnicoId?: string;
  tipo: 'PREVENTIVA' | 'CORRETIVA' | 'EMERGENCIAL_SOS';
  prioridade: 'BAIXA' | 'MEDIA' | 'ALTA' | 'CRITICA';
  descricao: string;
  fotoEvidenciaUrl?: string;
}

export interface BaixarMaterialDTO {
  osId: string;
  itemId: string;
  quantidade: number;
}

export interface ConcluirOSDTO {
  osId: string;
  assinaturaBase64: string;
  checklistAtualizado: Array<{
    id: string;
    conforme: boolean;
    valorMedido?: string;
  }>;
}

export class OrdemServicoService {
  constructor(private readonly prisma: any) {}

  async buscarAtivoPorQRCode(qrCodeTag: string) {
    const ativo = await this.prisma.ativoEquipamento.findUnique({
      where: { qrCodeTag },
      include: {
        local: true,
        especialidade: true,
        ordensServico: {
          where: { status: { in: ['ABERTA', 'EM_ANDAMENTO', 'AGUARDANDO_PECA'] } },
          orderBy: { abertaEm: 'desc' },
          include: { checklistItens: true, materiaisUsados: { include: { item: true } } }
        }
      }
    });

    if (!ativo) {
      throw new Error(`Etiqueta QR [${qrCodeTag}] não localizada no inventário.`);
    }

    return {
      ativo,
      osPendentePrincipal: ativo.ordensServico[0] || null
    };
  }

  async criarOrdemServico(dados: CriarOSDTO) {
    const especialidade = await this.prisma.especialidade.findUnique({
      where: { codigo: dados.especialidadeCodigo }
    });

    const subcategoria = await this.prisma.servicoSubcategoria.findFirst({
      where: {
        especialidadeId: especialidade?.id,
        OR: [{ id: dados.subcategoriaId }, { nome: dados.subcategoriaId }]
      }
    });

    if (!especialidade || !subcategoria) {
      throw new Error('Especialidade ou subcategoria inválida.');
    }

    const tarefasPadrao = (subcategoria.checklistPadrao as string[]) || [];
    const anoAtual = new Date().getFullYear();
    const sufixoAleatorio = Math.floor(100 + Math.random() * 899);

    return this.prisma.ordemServico.create({
      data: {
        codigoExibicao: `OS-${anoAtual}-${sufixoAleatorio}`,
        imovelId: dados.imovelId,
        especialidadeId: especialidade.id,
        subcategoriaId: subcategoria.id,
        ativoId: dados.ativoId || null,
        solicitanteId: dados.solicitanteId,
        tecnicoId: dados.tecnicoId || null,
        tipo: dados.tipo,
        prioridade: dados.prioridade,
        status: 'ABERTA',
        descricao: dados.descricao,
        fotoEvidenciaUrl: dados.fotoEvidenciaUrl || null,
        checklistItens: {
          create: tarefasPadrao.map((tarefa, index) => ({
            ordem: index + 1,
            descricaoTarefa: tarefa,
            conforme: false
          }))
        }
      },
      include: {
        especialidade: true,
        subcategoria: true,
        checklistItens: true
      }
    });
  }

  async baixarMaterialNaOS({ osId, itemId, quantidade }: BaixarMaterialDTO) {
    return this.prisma.$transaction(async (tx: any) => {
      const itemEstoque = await tx.almoxarifadoItem.findFirst({
        where: {
          OR: [{ id: itemId }, { sku: itemId }]
        }
      });

      if (!itemEstoque) {
        throw new Error('Material não encontrado no almoxarifado.');
      }
      if (itemEstoque.saldoAtual < quantidade) {
        throw new Error(
          `Saldo insuficiente para "${itemEstoque.nome}". Disponível: ${itemEstoque.saldoAtual} ${itemEstoque.unidade}.`
        );
      }

      const itemAtualizado = await tx.almoxarifadoItem.update({
        where: { id: itemEstoque.id },
        data: { saldoAtual: { decrement: quantidade } }
      });

      const registroConsumo = await tx.oSMaterialUtilizado.create({
        data: { osId, itemId: itemEstoque.id, quantidade },
        include: { item: true }
      });

      return {
        consumo: registroConsumo,
        alertaEstoqueMinimo: itemAtualizado.saldoAtual <= itemAtualizado.estoqueMinimo
      };
    });
  }

  async concluirOrdemServico({ osId, assinaturaBase64, checklistAtualizado }: ConcluirOSDTO) {
    return this.prisma.$transaction(async (tx: any) => {
      const osAlvo = await tx.ordemServico.findFirst({
        where: { OR: [{ id: osId }, { codigoExibicao: osId }] }
      });

      if (!osAlvo) {
        throw new Error(`Ordem de Serviço [${osId}] não encontrada.`);
      }

      if (Array.isArray(checklistAtualizado)) {
        for (const item of checklistAtualizado) {
          if (item.id && item.id.length > 10) {
            await tx.oSChecklistItem.updateMany({
              where: { id: item.id, osId: osAlvo.id },
              data: {
                conforme: item.conforme,
                valorMedido: item.valorMedido || null
              }
            });
          }
        }
      }

      const assinaturaUrl = assinaturaBase64
        ? `https://storage.meularplus.com.br/assinaturas/${osAlvo.id}.png`
        : null;
      const laudoPdfUrl = `https://storage.meularplus.com.br/laudos/${osAlvo.id}.pdf`;

      return tx.ordemServico.update({
        where: { id: osAlvo.id },
        data: {
          status: 'CONCLUIDA',
          concluidaEm: new Date(),
          assinaturaUrl,
          laudoPdfUrl
        },
        include: {
          checklistItens: true,
          materiaisUsados: { include: { item: true } }
        }
      });
    });
  }

  async gerarIndicadoresBI(imovelId: string) {
    const [todasOS, estoqueCritico, tarefasHome] = await Promise.all([
      this.prisma.ordemServico.findMany({
        where: { imovelId },
        include: { especialidade: true }
      }),
      this.prisma.almoxarifadoItem.findMany({
        where: { imovelId }
      }),
      this.prisma.checklistResidencial.findMany({
        where: { imovelId }
      })
    ]);

    const totalOS = todasOS.length;
    const concluidas = todasOS.filter((o: any) => o.status === 'CONCLUIDA').length;
    const preventivas = todasOS.filter((o: any) => o.tipo === 'PREVENTIVA').length;
    const homeConcluidas = tarefasHome.filter((t: any) => t.concluido).length;

    return {
      kpis: {
        totalOS,
        taxaConclusaoPct: totalOS > 0 ? Math.round((concluidas / totalOS) * 100) : 0,
        proporcaoPreventivaPct: totalOS > 0 ? Math.round((preventivas / totalOS) * 100) : 0,
        saudePreventivaLarPct:
          tarefasHome.length > 0 ? Math.round((homeConcluidas / tarefasHome.length) * 100) : 0,
        itensAbaixoDoMinimo: estoqueCritico.filter((i: any) => i.saldoAtual <= i.estoqueMinimo)
      },
      distribuicaoPorEspecialidade: ['ELETRICA', 'HIDRAULICA', 'CIVIL', 'CLIMATIZACAO'].map((cod) => {
        const qtd = todasOS.filter((o: any) => o.especialidade.codigo === cod).length;
        return {
          especialidade: cod,
          quantidade: qtd,
          percentual: totalOS > 0 ? Math.round((qtd / totalOS) * 100) : 0
        };
      })
    };
  }
}