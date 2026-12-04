import { PrismaClient, CodigoEspecialidade, PerfilUsuario } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Iniciando seed do banco de dados MeuLar+ OS...');

  // Evita duplicar dados se o seed rodar novamente no Railway
  const usuarioExistente = await prisma.usuario.findUnique({
    where: { email: 'jonathan@meularplus.com.br' }
  });

  if (usuarioExistente) {
    console.log('✅ Banco já populado anteriormente. Pulando seed.');
    return;
  }

  // 1. Criar Imóvel Principal
  const imovel = await prisma.imovel.create({
    data: {
      nome: 'Residência & Torre MeuLar+ (Jonathan Elias)',
      tipo: 'RESIDENCIAL_MEULAR',
      endereco: 'Jaboatão dos Guararapes - PE'
    }
  });

  // 2. Criar Usuário Gestor / Fundador
  const admin = await prisma.usuario.create({
    data: {
      imovelId: imovel.id,
      nome: 'Jonathan Elias Nascimento Silva',
      email: 'jonathan@meularplus.com.br',
      senhaHash: '$2b$10$hash_seguro_exemplo',
      perfil: PerfilUsuario.ADMIN_GESTOR
    }
  });

  // 3. Cadastrar Especialidades e Subcategorias
  const espEletrica = await prisma.especialidade.create({
    data: {
      codigo: CodigoEspecialidade.ELETRICA,
      nome: 'Elétrica',
      icone: 'fa-bolt',
      corBadge: 'amber',
      subcategorias: {
        create: [
          {
            nome: 'Tomadas',
            checklistPadrao: [
              'Verificar tensão de entrada e balanceamento das fases (110V/220V)',
              'Inspecionar aperto dos bornes e disjuntores no quadro',
              'Testar funcionamento de tomadas e dispositivo DR/DPS'
            ]
          },
          {
            nome: 'Circuito 110/220V',
            checklistPadrao: [
              'Conferir bitola dos condutores e identificação fase/neutro/terra',
              'Medir tensão nominal em vazio e sob carga',
              'Validar atuação do disjuntor correspondente'
            ]
          },
          {
            nome: 'Troca de Disjuntor',
            checklistPadrao: [
              'Desenergizar circuito e aplicar bloqueio de segurança',
              'Substituir disjuntor e aplicar torque adequado nos bornes',
              'Testar religamento e estabilidade térmica'
            ]
          },
          {
            nome: 'Retrofit',
            checklistPadrao: [
              'Desenergizar circuito de iluminação',
              'Instalar drivers e painéis LED de alta eficiência',
              'Validar luminosidade e consumo em carga'
            ]
          }
        ]
      }
    },
    include: { subcategorias: true }
  });

  const espHidraulica = await prisma.especialidade.create({
    data: {
      codigo: CodigoEspecialidade.HIDRAULICA,
      nome: 'Hidráulica',
      icone: 'fa-water',
      corBadge: 'blue',
      subcategorias: {
        create: [
          {
            nome: 'Bombas',
            checklistPadrao: [
              'Inspecionar estanqueidade de conexões e válvulas',
              'Verificar pressão manométrica na linha',
              'Checar ruído, vibração e selo mecânico da bomba'
            ]
          },
          {
            nome: 'Conexões',
            checklistPadrao: [
              'Verificar vedações e registros de gaveta/esfera',
              'Testar ausência de gotejamento sob pressão'
            ]
          }
        ]
      }
    }
  });

  await prisma.especialidade.create({
    data: {
      codigo: CodigoEspecialidade.CIVIL,
      nome: 'Civil',
      icone: 'fa-trowel-bricks',
      corBadge: 'orange',
      subcategorias: {
        create: [
          {
            nome: 'Pintura em Geral',
            checklistPadrao: [
              'Preparar superfície e aplicar fundo preparador',
              'Aplicar massa corrida e lixar para nivelamento',
              'Aplicar duas demãos de tinta e inspecionar acabamento'
            ]
          },
          {
            nome: 'Emassamento',
            checklistPadrao: [
              'Corrigir fissuras e imperfeições',
              'Lixar superfície até atingir nivelamento uniforme'
            ]
          }
        ]
      }
    }
  });

  // 4. Criar Locais e Ativos com Etiquetas QR Code
  const localSubestacao = await prisma.localSetor.create({
    data: { imovelId: imovel.id, nome: 'Térreo • Quadro Geral', pavimento: 'Térreo' }
  });

  const ativoQGBT = await prisma.ativoEquipamento.create({
    data: {
      imovelId: imovel.id,
      localId: localSubestacao.id,
      especialidadeId: espEletrica.id,
      qrCodeTag: 'QGBT-01',
      nome: 'Quadro Geral QGBT-01',
      tensaoNominal: '220V / 127V'
    }
  });

  // 5. Criar Ordem de Serviço Inicial para Demonstração em Tempo Real
  await prisma.ordemServico.create({
    data: {
      codigoExibicao: 'OS-2026-101',
      imovelId: imovel.id,
      especialidadeId: espEletrica.id,
      subcategoriaId: espEletrica.subcategorias[2].id,
      ativoId: ativoQGBT.id,
      solicitanteId: admin.id,
      tecnicoId: admin.id,
      tipo: 'CORRETIVA',
      prioridade: 'CRITICA',
      status: 'EM_ANDAMENTO',
      descricao: 'Substituição de disjuntor tripolar 63A no circuito de alimentação 220V.',
      checklistItens: {
        create: [
          { ordem: 1, descricaoTarefa: 'Desenergizar circuito e aplicar bloqueio de segurança', valorMedido: '0V', conforme: true },
          { ordem: 2, descricaoTarefa: 'Substituir disjuntor e aplicar torque adequado nos bornes', valorMedido: 'Torque OK', conforme: false }
        ]
      }
    }
  });

  // 6. Popular Itens Iniciais do Almoxarifado
  await prisma.almoxarifadoItem.createMany({
    data: [
      { imovelId: imovel.id, sku: 'MAT-01', categoria: 'Elétrica', nome: 'Disjuntor Tripolar DIN 63A Curva C', unidade: 'un', saldoAtual: 4, estoqueMinimo: 2, custoUnitario: 89.90 },
      { imovelId: imovel.id, sku: 'MAT-04', categoria: 'Hidráulica', nome: 'Selo Mecânico 1.1/4" Motobomba', unidade: 'un', saldoAtual: 1, estoqueMinimo: 2, custoUnitario: 145.00 },
      { imovelId: imovel.id, sku: 'MAT-07', categoria: 'Civil', nome: 'Tinta Acrílica Fosca Branco Gelo 18L', unidade: 'lata', saldoAtual: 2, estoqueMinimo: 2, custoUnitario: 320.00 }
    ]
  });

  // 7. Popular Checklist Preventivo MeuLar+ Home
  await prisma.checklistResidencial.createMany({
    data: [
      {
        imovelId: imovel.id,
        area: CodigoEspecialidade.ELETRICA,
        periodicidade: 'Mensal',
        titulo: 'Teste do Botão "T" no Disjuntor DR',
        descricao: 'Pressionar o botão de teste do dispositivo DR no quadro elétrico.',
        insightDica: 'Ao apertar, a chave deve desarmar imediatamente. Depois basta religar.',
        concluido: true
      },
      {
        imovelId: imovel.id,
        area: CodigoEspecialidade.HIDRAULICA,
        periodicidade: 'Semestral',
        titulo: 'Limpeza da Caixa d\'Água e Boia de Nível',
        descricao: 'Higienizar o reservatório residencial e conferir a vedação da boia.',
        insightDica: 'Verifique também a vedação da tampa contra insetos.',
        concluido: false
      }
    ]
  });

  console.log('✅ Seed concluído com sucesso! Admin:', admin.email);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });