import express from "express";
import sqlite3 from "sqlite3";
import bodyParser from "body-parser";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import multer from "multer";
import session from "express-session";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// 🔑 CONFIGURAÇÃO DO DISCORD
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL || "https://discord.com/api/webhooks/1432457635763978323/uA3LroMDpwubuueV_bqzndcHPFLS5uKBVEIczN5ajj8YMLHcCiqhNqBVOAXB9GWNaTMr";

// Middleware
app.use(bodyParser.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// Sessão
app.use(session({
  secret: "um-segredo-top-123",
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 8 }
}));

// DB
const dbPath = path.join(__dirname, "database.sqlite");
const db = new sqlite3.Database(dbPath);

// Criar pastas necessárias
[path.join(__dirname, "uploads"), path.join(__dirname, "backups")].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
});

// 🚀 SISTEMA DE BACKUP PARA DISCORD
async function enviarBackupParaDiscord() {
  try {
    console.log('🔄 Iniciando backup automático para Discord...');
    
    if (!DISCORD_WEBHOOK_URL || DISCORD_WEBHOOK_URL.includes("SEU_WEBHOOK_AQUI")) {
      console.log('❌ Webhook do Discord não configurado');
      return false;
    }
    
    const data = new Date().toLocaleString('pt-BR');
    const backupPath = path.join(__dirname, 'backups', `backup-${Date.now()}.sqlite`);
    
    // Fazer cópia do banco
    fs.copyFileSync(dbPath, backupPath);
    
    // Verificar tamanho do arquivo
    const stats = fs.statSync(backupPath);
    const fileSizeMB = stats.size / (1024 * 1024);
    
    if (fileSizeMB > 8) {
      console.log(`⚠️ Arquivo muito grande para Discord: ${fileSizeMB.toFixed(2)}MB`);
      fs.unlinkSync(backupPath);
      return false;
    }
    
    // Preparar dados para enviar
    const fileBuffer = fs.readFileSync(backupPath);
    
    // Usar FormData nativo do Node.js
    const FormData = (await import('form-data')).default;
    const form = new FormData();
    form.append('file', fileBuffer, `backup-${Date.now()}.sqlite`);
    form.append('content', `📦 **BACKUP AUTOMÁTICO** \n🕒 ${data}\n💾 Tamanho: ${fileSizeMB.toFixed(2)}MB\n✅ Backup realizado com sucesso!`);

    // Enviar para Discord
    const response = await fetch(DISCORD_WEBHOOK_URL, {
      method: 'POST',
      body: form
    });

    // Limpar arquivo temporário
    fs.unlinkSync(backupPath);

    if (response.ok) {
      console.log('✅ Backup enviado para Discord com sucesso!');
      return true;
    } else {
      console.error('❌ Erro ao enviar backup para Discord:', await response.text());
      return false;
    }
    
  } catch (error) {
    console.error('❌ Erro no sistema de backup:', error);
    return false;
  }
}

// 🕐 AGENDAR BACKUP AUTOMÁTICO
function iniciarBackupAutomatico() {
  if (!DISCORD_WEBHOOK_URL || DISCORD_WEBHOOK_URL.includes("SEU_WEBHOOK_AQUI")) {
    console.log('⚠️ Sistema de backup desativado - Configure o webhook do Discord');
    return;
  }

  // Backup inicial após 10 segundos
  setTimeout(() => {
    enviarBackupParaDiscord().then(success => {
      if (success) {
        console.log('✅ Backup inicial realizado com sucesso!');
      } else {
        console.log('⚠️ Falha no backup inicial, tentando novamente em 1 hora...');
        setTimeout(enviarBackupParaDiscord, 60 * 60 * 1000);
      }
    });
  }, 10000);

  // Agendar backups a cada 24 horas
  setInterval(() => {
    enviarBackupParaDiscord();
  }, 24 * 60 * 60 * 1000);

  console.log('🔄 Sistema de backup automático iniciado (24h)');
}

// Criar tabelas do banco de dados
db.serialize(() => {
  const tables = [
    `CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password TEXT,
      role TEXT
    )`,
    
    `CREATE TABLE IF NOT EXISTS registros_estudo (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      semana INTEGER,
      dia TEXT,
      materia TEXT,
      teoria REAL,
      exercicio REAL,
      correcao REAL,
      revisao REAL,
      tempo_liquido REAL,
      acertos INTEGER,
      total INTEGER,
      rendimento REAL,
      assuntos TEXT,
      data_envio TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id)
    )`,
    
    `CREATE TABLE IF NOT EXISTS user_metas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      meta_valor INTEGER,
      descricao TEXT,
      criado_por INTEGER,
      data_criacao TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id),
      FOREIGN KEY(criado_por) REFERENCES users(id)
    )`,
    
    `CREATE TABLE IF NOT EXISTS simulados (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER,
      nome_simulado TEXT,
      linguagens INTEGER,
      humanas INTEGER,
      exatas INTEGER,
      natureza INTEGER,
      data_envio TEXT,
      FOREIGN KEY(usuario_id) REFERENCES users(id)
    )`
  ];

  tables.forEach(sql => db.run(sql));

  // Adicionar coluna assuntos se não existir
  db.run("ALTER TABLE registros_estudo ADD COLUMN assuntos TEXT DEFAULT '[]'", (err) => {
    // Ignora erro se a coluna já existir
  });

  // Inserir usuários padrão
  db.run(
    `INSERT OR IGNORE INTO users (username, password, role) VALUES 
     ('dev','root123','dev'),
     ('admin','1234','admin'),
     ('usuario','1234','user')`
  );
});

// Sistema de permissões
const roleOrder = { user: 0, admin: 1, dev: 2 };

function requireMinRole(minRole) {
  return (req, res, next) => {
    const user = req.session.user;
    if (!user) {
      return res.status(401).json({ success: false, message: "Não autenticado" });
    }
    if ((roleOrder[user.role] ?? 0) < (roleOrder[minRole] ?? 0)) {
      return res.status(403).json({ success: false, message: "Permissão negada" });
    }
    next();
  };
}

// Logger de requisições
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// 📦 ROTAS DE BACKUP
app.post("/backup-now", requireMinRole("dev"), async (req, res) => {
  try {
    const success = await enviarBackupParaDiscord();
    if (success) {
      res.json({ success: true, message: "Backup enviado para Discord com sucesso!" });
    } else {
      res.status(500).json({ success: false, message: "Erro ao enviar backup" });
    }
  } catch (error) {
    console.error("Erro no backup manual:", error);
    res.status(500).json({ success: false, message: "Erro interno no backup" });
  }
});

app.get("/backup-status", requireMinRole("dev"), (req, res) => {
  const nextBackup = new Date(Date.now() + 24 * 60 * 60 * 1000);
  res.json({
    success: true,
    status: "Ativo",
    proximoBackup: nextBackup.toLocaleString('pt-BR'),
    webhookConfigurado: !!DISCORD_WEBHOOK_URL && !DISCORD_WEBHOOK_URL.includes("SEU_WEBHOOK_AQUI")
  });
});

// 🔐 ROTAS DE AUTENTICAÇÃO
app.post("/login", (req, res) => {
  const { username, password } = req.body;
  db.get("SELECT * FROM users WHERE username = ? AND password = ?", [username, password], (err, user) => {
    if (err) {
      console.error("Erro DB /login:", err);
      return res.status(500).json({ success: false, message: "Erro no servidor" });
    }
    if (!user) return res.status(401).json({ success: false, message: "Login inválido" });

    req.session.user = { id: user.id, username: user.username, role: user.role };

    const redirects = {
      'dev': '/dev.html',
      'admin': '/admin.html',
      'user': '/dashboard.html'
    };

    return res.json({ 
      success: true, 
      redirect: redirects[user.role] || '/dashboard.html' 
    });
  });
});

app.get("/dashboard.html", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "dashboard.html"));
});

app.get("/me", (req, res) => {
  if (!req.session.user) return res.json({ logged: false });
  res.json({ logged: true, user: req.session.user });
});

app.post("/logout", (req, res) => {
  req.session.destroy(() => res.json({ success: true }));
});

// 👥 ROTAS DE USUÁRIOS
app.post("/add-user", requireMinRole("admin"), (req, res) => {
  const { username, password, role } = req.body;
  if (!username || !password || !role) {
    return res.status(400).json({ success: false, message: "Campos faltando" });
  }

  db.run("INSERT INTO users (username, password, role) VALUES (?,?,?)", 
    [username, password, role], 
    function(err) {
      if (err) {
        if (err.message.includes("UNIQUE")) {
          return res.json({ success: false, message: "Usuário já existe!" });
        }
        console.error("Erro DB /add-user:", err);
        return res.status(500).json({ success: false, message: "Erro ao adicionar usuário" });
      }
      res.json({ success: true, message: "Usuário criado com sucesso!", id: this.lastID });
    }
  );
});

app.get("/users-list", requireMinRole("admin"), (req, res) => {
  db.all("SELECT id, username, role FROM users ORDER BY username COLLATE NOCASE", (err, rows) => {
    if (err) {
      console.error("Erro DB /users-list:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar usuários" });
    }
    res.json({ success: true, users: rows });
  });
});

// 📚 ROTAS DE REGISTROS DE ESTUDO
app.post("/salvar-registro", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const {
    semana, dia, materia,
    teoria = 0, exercicio = 0, correcao = 0, revisao = 0,
    tempo_liquido = 0, acertos = 0, total = 0, rendimento = 0,
    assuntos = "[]"
  } = req.body;

  const sql = `INSERT INTO registros_estudo (
    usuario_id, semana, dia, materia, teoria, exercicio, correcao, revisao, tempo_liquido,
    acertos, total, rendimento, assuntos, data_envio
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`;

  db.run(sql, [
    sessUser.id, semana, dia, materia, teoria, exercicio, correcao, revisao, tempo_liquido,
    acertos, total, rendimento, assuntos
  ], (err) => {
    if (err) {
      console.error("Erro DB /salvar-registro:", err);
      return res.status(500).json({ success: false, message: "Erro ao salvar registro." });
    }
    res.json({ success: true, message: "Registro salvo com sucesso!" });
  });
});

app.get("/registro", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const { semana, dia, materia } = req.query;
  db.get(
    `SELECT * FROM registros_estudo
     WHERE usuario_id = ? AND semana = ? AND dia = ? AND materia = ?
     ORDER BY id DESC LIMIT 1`,
    [sessUser.id, semana, dia, materia],
    (err, row) => {
      if (err) {
        console.error("Erro DB /registro:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar registro" });
      }
      res.json({ success: true, registro: row || null });
    }
  );
});

// 🎯 ROTAS DE METAS
app.post("/set-meta", requireMinRole("admin"), (req, res) => {
  const { usuarioId, meta_valor, descricao } = req.body;
  if (!usuarioId || meta_valor === undefined) {
    return res.status(400).json({ success: false, message: "UsuarioId e meta_valor são obrigatórios" });
  }

  const sql = `INSERT INTO user_metas (usuario_id, meta_valor, descricao, criado_por, data_criacao)
               VALUES (?, ?, ?, ?, datetime('now'))`;

  db.run(sql, [usuarioId, meta_valor, descricao || null, req.session.user.id], function(err) {
    if (err) {
      console.error("Erro DB /set-meta:", err);
      return res.status(500).json({ success: false, message: "Erro ao salvar meta" });
    }
    res.json({ success: true, message: "Meta definida com sucesso", id: this.lastID });
  });
});

app.get("/my-meta", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.get(
    `SELECT um.*, u.username as criado_por_username 
     FROM user_metas um 
     LEFT JOIN users u ON u.id = um.criado_por 
     WHERE um.usuario_id = ? 
     AND datetime(um.data_criacao) > datetime('now', '-1 day')
     ORDER BY um.data_criacao DESC LIMIT 1`,
    [sessUser.id],
    (err, row) => {
      if (err) {
        console.error("Erro DB /my-meta:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar meta" });
      }
      res.json({ success: true, meta: row || null });
    }
  );
});

// 📊 ROTAS DE SIMULADOS
app.post("/salvar-simulado", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  const { nome_simulado, linguagens, humanas, exatas, natureza } = req.body;

  db.run(
    `INSERT INTO simulados (usuario_id, nome_simulado, linguagens, humanas, exatas, natureza, data_envio)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
    [sessUser.id, nome_simulado, linguagens, humanas, exatas, natureza],
    function(err) {
      if (err) {
        console.error("Erro DB /salvar-simulado:", err);
        return res.status(500).json({ success: false, message: "Erro ao salvar simulado." });
      }
      res.json({ success: true, message: "Simulado salvo com sucesso!" });
    }
  );
});

app.get("/meus-simulados", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.all("SELECT * FROM simulados WHERE usuario_id = ? ORDER BY data_envio DESC", [sessUser.id], (err, rows) => {
    if (err) {
      console.error("Erro DB /meus-simulados:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar simulados" });
    }
    res.json({ success: true, simulados: rows });
  });
});

// 💾 ROTAS DE BACKUP DO BANCO (upload/download)
const upload = multer({ dest: "uploads/" });

app.get("/download-db", requireMinRole("dev"), (req, res) => {
  res.download(dbPath, "database_backup.sqlite", (err) => {
    if (err) console.error("Erro no download:", err);
  });
});

app.post("/upload-db", requireMinRole("dev"), upload.single("dbfile"), (req, res) => {
  const uploadedPath = req.file.path;
  const backupName = path.join(__dirname, `backups/backup_${Date.now()}.sqlite`);
  
  try {
    // Fazer backup antes de substituir
    if (fs.existsSync(dbPath)) {
      fs.copyFileSync(dbPath, backupName);
    }
    
    // Substituir banco
    fs.copyFileSync(uploadedPath, dbPath);
    fs.unlinkSync(uploadedPath);
    
    res.json({ success: true, message: "Banco de dados substituído com sucesso! Backup criado." });
  } catch (err) {
    console.error("Erro ao substituir banco:", err);
    res.status(500).json({ success: false, message: "Erro ao atualizar banco de dados." });
  }
});

// ROTAS ADICIONAIS (mantidas do código original)
app.get("/users", requireMinRole("dev"), (req, res) => {
  db.all("SELECT id, username, role FROM users", (err, rows) => {
    if (err) {
      console.error("Erro DB /users:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar usuários" });
    }
    res.json({ success: true, users: rows });
  });
});

app.get("/get-users", (req, res) => {
  db.all("SELECT id, username, role FROM users", [], (err, rows) => {
    if (err) {
      console.error("Erro DB /get-users:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar usuários" });
    }
    res.json({ success: true, users: rows });
  });
});

app.get("/registros/:usuarioId", requireMinRole("admin"), (req, res) => {
  const { usuarioId } = req.params;
  db.all("SELECT * FROM registros_estudo WHERE usuario_id = ? ORDER BY data_envio DESC", [usuarioId], (err, rows) => {
    if (err) {
      console.error("Erro DB /registros/:usuarioId", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar" });
    }
    res.json({ success: true, registros: rows });
  });
});

app.get("/meus-registros", (req, res) => {
  const sessUser = req.session.user;
  if (!sessUser) return res.status(401).json({ success: false, message: "Não autenticado" });

  db.all("SELECT * FROM registros_estudo WHERE usuario_id = ? ORDER BY semana, dia, materia", [sessUser.id], (err, rows) => {
    if (err) {
      console.error("Erro DB /meus-registros:", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar registros" });
    }
    res.json({ success: true, registros: rows });
  });
});

app.get("/simulados/:usuarioId", requireMinRole("admin"), (req, res) => {
  const { usuarioId } = req.params;
  db.all("SELECT s.*, u.username FROM simulados s JOIN users u ON s.usuario_id = u.id WHERE s.usuario_id = ? ORDER BY s.data_envio DESC", [usuarioId], (err, rows) => {
    if (err) {
      console.error("Erro DB /simulados/:usuarioId", err);
      return res.status(500).json({ success: false, message: "Erro ao buscar simulados" });
    }
    res.json({ success: true, simulados: rows });
  });
});

app.get("/user-metas/:usuarioId", requireMinRole("admin"), (req, res) => {
  const { usuarioId } = req.params;
  
  db.all(
    `SELECT m.*, u.username as criado_por_username,
            CASE 
              WHEN datetime(m.data_criacao) < datetime('now', '-1 day') THEN 'expirada'
              ELSE 'ativa'
            END as status
     FROM user_metas m 
     LEFT JOIN users u ON u.id = m.criado_por 
     WHERE m.usuario_id = ? 
     ORDER BY m.data_criacao DESC`,
    [usuarioId],
    (err, rows) => {
      if (err) {
        console.error("Erro DB /user-metas/:usuarioId:", err);
        return res.status(500).json({ success: false, message: "Erro ao buscar metas" });
      }
      res.json({ success: true, metas: rows });
    }
  );
});

// 🔒 Configurações específicas para production
const isProduction = process.env.NODE_ENV === 'production';

// Configuração de sessão para production
app.use(session({
  secret: process.env.SESSION_SECRET || "um-segredo-top-123",
  resave: false,
  saveUninitialized: false,
  cookie: { 
    maxAge: 1000 * 60 * 60 * 8,
    secure: isProduction, // HTTPS em production
    httpOnly: true
  }
}));

// 🎯 Health Check para Railway
app.get('/health', (req, res) => {
  db.get("SELECT 1 as status", (err, row) => {
    if (err) {
      return res.status(500).json({ 
        status: 'error', 
        database: 'offline',
        timestamp: new Date().toISOString()
      });
    }
    res.json({ 
      status: 'healthy', 
      database: 'online',
      environment: process.env.NODE_ENV || 'development',
      timestamp: new Date().toISOString()
    });
  });
});

// 🚀 Iniciar servidor com tratamento de porta
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Servidor rodando na porta ${PORT}`);
  console.log(`🌍 Ambiente: ${process.env.NODE_ENV || 'development'}`);
  
  if (isProduction) {
    console.log('✅ Modo production ativo');
    iniciarBackupAutomatico();
  } else {
    console.log('🛠️ Modo desenvolvimento');
  }
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('🔄 Recebido SIGTERM, encerrando graciosamente...');
  server.close(() => {
    db.close((err) => {
      if (err) {
        console.error('Erro ao fechar banco:', err);
        process.exit(1);
      }
      console.log('✅ Servidor e banco encerrados');
      process.exit(0);
    });
  });
});

// Iniciar servidor
app.listen(PORT, () => {
  console.log(`🚀 Servidor rodando na porta ${PORT}`);
  iniciarBackupAutomatico();
});