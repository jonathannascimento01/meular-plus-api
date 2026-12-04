import Fastify, { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import bcrypt from 'bcryptjs';
import { PrismaClient, PerfilUsuario } from '@prisma/client';
import { OrdemServicoService } from './services/OrdemServicoService';

const prisma = new PrismaClient();
const osService = new OrdemServicoService(prisma);

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });

  await app.register(cors, { origin: true });
  await app.register(jwt, {
    secret: process.env.JWT_SECRET || 'meular_plus_super_secret_key_2026'
  });

  app.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch (err) {
      return reply.status(401).send({ error: 'Token inválido ou expirado.' });
    }
  });

  // Healthcheck para o Railway
  app.get('/health', async () => ({ status: 'ok', service: 'meular-plus-os-api' }));

  // 1A. Cadastro de Novo Usuário (Com Hash Bcrypt)
  app.post('/api/v1/auth/register', async (request, reply) => {
    const { nome, email, senha, perfil, nomeImovel } = request.body as {
      nome: string;
      email: string;
      senha: string;
      perfil?: PerfilUsuario;
      nomeImovel?: string;
    };

    if (!nome || !email || !senha) {
      return reply.status(400).send({ error: 'Nome, e-mail e senha são obrigatórios.' });
    }

    if (senha.length < 6) {
      return reply.status(400).send({ error: 'A senha deve ter no mínimo 6 caracteres.' });
    }

    const emailNormalizado = email.trim().toLowerCase();
    const usuarioExistente = await prisma.usuario.findUnique({
      where: { email: emailNormalizado }
    });

    if (usuarioExistente) {
      return reply.status(409).send({ error: 'Este e-mail já está cadastrado no MeuLar+ OS.' });
    }

    // Vincula ao imóvel principal existente ou cria um novo imóvel se informado
    let imovel = await prisma.imovel.findFirst();
    if (!imovel || (nomeImovel && nomeImovel.trim().length > 0)) {
      imovel = await prisma.imovel.create({
        data: {
          nome: nomeImovel?.trim() || `Residência de ${nome.trim()}`,
          tipo: 'RESIDENCIAL_MEULAR'
        }
      });
    }

    const senhaHash = await bcrypt.hash(senha, 10);

    const novoUsuario = await prisma.usuario.create({
      data: {
        imovelId: imovel.id,
        nome: nome.trim(),
        email: emailNormalizado,
        senhaHash,
        perfil: perfil || PerfilUsuario.MORADOR_PROPRIETARIO
      },
      include: { imovel: true }
    });

    const token = app.jwt.sign({
      sub: novoUsuario.id,
      imovelId: novoUsuario.imovelId,
      perfil: novoUsuario.perfil,
      nome: novoUsuario.nome
    });

    return reply.status(201).send({
      token,
      usuario: {
        id: novoUsuario.id,
        nome: novoUsuario.nome,
        email: novoUsuario.email,
        perfil: novoUsuario.perfil,
        imovel: novoUsuario.imovel
      }
    });
  });

  // 1B. Autenticação (Login com validação Bcrypt)
  app.post('/api/v1/auth/login', async (request, reply) => {
    const { email, senha } = request.body as { email: string; senha: string };

    if (!email || !senha) {
      return reply.status(400).send({ error: 'E-mail e senha são obrigatórios.' });
    }

    const usuario = await prisma.usuario.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { imovel: true }
    });

    if (!usuario || !usuario.ativo) {
      return reply.status(401).send({ error: 'Credenciais inválidas ou usuário inativo.' });
    }

    // Valida senha com bcrypt (mantendo compatibilidade caso haja seed legado)
    const senhaValida = usuario.senhaHash.startsWith('$2')
      ? await bcrypt.compare(senha, usuario.senhaHash)
      : senha === 'meular2026';

    if (!senhaValida) {
      return reply.status(401).send({ error: 'E-mail ou senha incorretos.' });
    }

    const token = app.jwt.sign({
      sub: usuario.id,
      imovelId: usuario.imovelId,
      perfil: usuario.perfil,
      nome: usuario.nome
    });

    return reply.send({
      token,
      usuario: {
        id: usuario.id,
        nome: usuario.nome,
        email: usuario.email,
        perfil: usuario.perfil,
        imovel: usuario.imovel
      }
    });
  });

  // 2. Comando Central (Ordens de Serviço & Estoque)
  app.get('/api/v1/ordens-servico', { preHandler: [(app as any).authenticate] }, async (request, reply) => {
    const { imovelId, especialidade, tipo, status, prioridade, busca } = request.query as any;

    if (!imovelId) {
      return reply.status(400).send({ error: 'O parâmetro imovelId é obrigatório.' });
    }

    return prisma.ordemServico.findMany({
      where: {
        imovelId,
        ...(especialidade && especialidade !== 'TODAS' ? { especialidade: { codigo: especialidade } } : {}),
        ...(tipo && tipo !== 'TODOS' ? { tipo } : {}),
        ...(status && status !== 'TODOS' ? { status } : {}),
        ...(prioridade && prioridade !== 'TODOS' ? { prioridade } : {}),
        ...(busca
          ? {
              OR: [
                { codigoExibicao: { contains: busca, mode: 'insensitive' } },
                { descricao: { contains: busca, mode: 'insensitive' } },
                { ativo: { nome: { contains: busca, mode: 'insensitive' } } }
              ]
            }
          : {})
      },
      include: {
        especialidade: true,
        subcategoria: true,
        ativo: { include: { local: true } },
        tecnico: { select: { id: true, nome: true } },
        checklistItens: { orderBy: { ordem: 'asc' } },
        materiaisUsados: { include: { item: true } }
      },
      orderBy: { abertaEm: 'desc' }
    });
  });

  app.post('/api/v1/ordens-servico', { preHandler: [(app as any).authenticate] }, async (request, reply) => {
    try {
      const novaOS = await osService.criarOrdemServico(request.body as any);
      return reply.status(201).send(novaOS);
    } catch (error: any) {
      return reply.status(400).send({ error: error.message });
    }
  });

  app.patch('/api/v1/ordens-servico/:id/status', { preHandler: [(app as any).authenticate] }, async (request) => {
    const { id } = request.params as { id: string };
    const { status } = request.body as { status: any };

    return prisma.ordemServico.update({
      where: { id },
      data: {
        status,
        ...(status === 'EM_ANDAMENTO' ? { iniciadaEm: new Date() } : {})
      }
    });
  });

  app.post('/api/v1/ordens-servico/:id/materiais', { preHandler: [(app as any).authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const { itemId, quantidade } = request.body as { itemId: string; quantidade: number };

    try {
      const resultado = await osService.baixarMaterialNaOS({ osId: id, itemId, quantidade });
      return reply.status(201).send(resultado);
    } catch (error: any) {
      return reply.status(400).send({ error: error.message });
    }
  });

  app.patch('/api/v1/ordens-servico/:id/concluir', { preHandler: [(app as any).authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = request.body as any;

    try {
      const osConcluida = await osService.concluirOrdemServico({ osId: id, ...body });
      return reply.send(osConcluida);
    } catch (error: any) {
      return reply.status(400).send({ error: error.message });
    }
  });

  // 3. MeuLar+ Home & Campo (QR Code & Prevenção)
  app.get('/api/v1/ativos/qr/:qrCodeTag', { preHandler: [(app as any).authenticate] }, async (request, reply) => {
    const { qrCodeTag } = request.params as { qrCodeTag: string };
    try {
      const dadosAtivo = await osService.buscarAtivoPorQRCode(qrCodeTag);
      return reply.send(dadosAtivo);
    } catch (error: any) {
      return reply.status(404).send({ error: error.message });
    }
  });

  app.get('/api/v1/meular/checklist', { preHandler: [(app as any).authenticate] }, async (request) => {
    const { imovelId, area } = request.query as { imovelId: string; area?: any };
    return prisma.checklistResidencial.findMany({
      where: {
        imovelId,
        ...(area && area !== 'TODAS' ? { area } : {})
      },
      orderBy: { titulo: 'asc' }
    });
  });

  app.patch('/api/v1/meular/checklist/:id/toggle', { preHandler: [(app as any).authenticate] }, async (request) => {
    const { id } = request.params as { id: string };
    const tarefa = await prisma.checklistResidencial.findUniqueOrThrow({ where: { id } });

    return prisma.checklistResidencial.update({
      where: { id },
      data: {
        concluido: !tarefa.concluido,
        ultimaExecucao: !tarefa.concluido ? new Date() : tarefa.ultimaExecucao
      }
    });
  });

  // 4. Relatórios & Business Intelligence
  app.get('/api/v1/relatorios/bi', { preHandler: [(app as any).authenticate] }, async (request) => {
    const { imovelId } = request.query as { imovelId: string };
    return osService.gerarIndicadoresBI(imovelId);
  });

  return app;
}

if (require.main === module) {
  buildServer().then((app) => {
    const port = Number(process.env.PORT) || 3333;
    app.listen({ port, host: '0.0.0.0' }, (err) => {
      if (err) {
        app.log.error(err);
        process.exit(1);
      }
      console.log(`🚀 MeuLar+ OS API rodando na porta ${port}`);
    });
  });
}