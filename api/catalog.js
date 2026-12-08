// Serverless Function Vercel: /api/catalog
import fs from "fs";
import path from "path";

export default async function handler(req, res) {
  const rootDir = process.cwd();
  const items = [];

  const fichasPath = path.join(rootDir, "fichas.txt");
  if (fs.existsSync(fichasPath)) {
    try {
      const raw = fs.readFileSync(fichasPath, "utf-8");
      const lines = raw.split(/\r?\n/).filter(Boolean);
      lines.forEach((line, idx) => {
        const parts = line.split("|").map(s => s.trim());
        if (parts.length >= 2) {
          const versions = [];
          if (parts[8]) versions.push({ label: "Dublado", servers: [{ name: "Opção 1", url: parts[8] }] });
          if (parts[9]) versions.push({ label: "Áudio original", servers: [{ name: "Opção 1", url: parts[9] }] });
          items.push({
            id: parts[0] || `vod-${idx}`,
            title: parts[1],
            type: (parts[2] || "filme").toLowerCase(),
            year: parts[3] || "2026",
            category: parts[4] || "Catálogo VOD",
            genres: parts[5] ? parts[5].split(",").map(g => g.trim()) : ["Geral"],
            poster: parts[6] || "https://images.unsplash.com/photo-1485846234645-a62644f84728?w=400&q=80",
            backdrop: parts[6] || "",
            synopsis: parts[7] || "Título disponível no catálogo VOD.",
            versions: versions.length ? versions : [{ label: "Áudio original", servers: [{ name: "Opção 1", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }] }]
          });
        }
      });
    } catch (e) {
      console.error("Erro ao ler fichas.txt:", e);
    }
  }

  if (!items.length) {
    items.push(
      {
        id: "odisseia-2026",
        title: "A Odisseia",
        type: "filme",
        year: "2026",
        category: "TOP LANÇAMENTOS 2026",
        genres: ["Épico", "Ação", "Aventura"],
        poster: "https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=500&q=80",
        backdrop: "https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1400&q=80",
        synopsis: "Acompanha o rei grego Odisseu em sua perigosa jornada de 20 anos para voltar a Ítaca após a Guerra de Troia, enfrentando monstros e deuses.",
        versions: [
          { label: "Áudio original", servers: [{ name: "Opção 1", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }] },
          { label: "Dublado", servers: [{ name: "Opção 1", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }] }
        ]
      },
      {
        id: "troia-classico",
        title: "Tróia",
        type: "filme",
        year: "2004",
        category: "TOP LANÇAMENTOS 2026",
        genres: ["Épico", "Ação", "Guerra"],
        poster: "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=500&q=80",
        synopsis: "A invasão da antiga cidade de Troia liderada pelo rei Agamenon e o lendário guerreiro Aquiles.",
        versions: [
          { label: "Dublado", servers: [{ name: "Opção 1", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }] }
        ]
      },
      {
        id: "imortais-2011",
        title: "Imortais",
        type: "filme",
        year: "2011",
        category: "TOP LANÇAMENTOS 2026",
        genres: ["Épico", "Ação", "Fantasia"],
        poster: "https://images.unsplash.com/photo-1534447677768-be436bb09401?w=500&q=80",
        synopsis: "Teseu é escolhido por Zeus para liderar a luta contra o implacável rei Hipérion na Grécia Antiga.",
        versions: [
          { label: "Áudio original", servers: [{ name: "Opção 1", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }] }
        ]
      },
      {
        id: "legionario-2020",
        title: "O Legionário",
        type: "filme",
        year: "2020",
        category: "TOP LANÇAMENTOS 2026",
        genres: ["Ação", "Aventura", "História"],
        poster: "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=500&q=80",
        synopsis: "Um soldado romano precisa atravessar territórios hostis para salvar seus companheiros cercados.",
        versions: [
          { label: "Dublado", servers: [{ name: "Opção 1", url: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8" }] }
        ]
      }
    );
  }

  res.status(200).json({ total: items.length, items });
}
