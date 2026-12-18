async function assignPositions(inputMembers) {
  // ステージ選択。kokonidattetenshihairu 等のステージに対応
  const stage = document.getElementById('stage-select')?.value || 'kokokarada';

  // ① ポジションと経験データを取得
  const positionsRes = await fetch(`data/${stage}/positions.json`);
  const experienceRes = await fetch(`data/${stage}/experience.json`);
  const positions = await positionsRes.json();
  const experienceData = await experienceRes.json();

  // ①.5 出演回数・最終出演日データ（experience_stats.json）を取得
  // 無いステージでも動くよう、失敗したら空として扱う
  let statsData = {};
  try {
    const statsRes = await fetch(`data/${stage}/experience_stats.json`);
    if (statsRes.ok) statsData = await statsRes.json();
  } catch (e) {
    statsData = {};
  }

  // ② 各メンバーの経験ポジション数（初日含む）をカウント
  const experienceCountMap = {};
  for (const member of inputMembers) experienceCountMap[member] = 0;
  positions.forEach(pos => {
    const base = pos.firstDayMember;
    if (inputMembers.includes(base)) experienceCountMap[base]++;
    const experienced = experienceData[base] || [];
    for (const m of experienced) {
      if (inputMembers.includes(m)) experienceCountMap[m]++;
    }
  });

  // ★ 固定ポジション（スコア70）の割り当て候補（ステージごとに設定）
  const fixedAssignmentsMap = {
    mokugekisha: {
      "運上弘菜ポジ": "石橋颯",
      "栗原紗英ポジ": "栗原紗英",
      "豊永阿紀ポジ": "豊永阿紀",
      "矢吹奈子ポジ": "北川陽彩",
      "渡部愛加里ポジ": "市村愛里"
    },
    kokonidattetenshihairu: {
      "今村麻莉愛ポジ": "田中伊桜莉",
      "栗山梨奈ポジ": "立花心良",
      "後藤陽菜乃ポジ": "福井可憐",
      "坂本愛玲菜ポジ": "森﨑冴彩",
      "武田智加ポジ": "秋吉優花",
      "田中美久ポジ": "今村麻莉愛",
      "松岡はなポジ": "井澤美優",
      "山下エミリーポジ": "栗山梨奈"
    }
  };
  const fixedAssignments = fixedAssignmentsMap[stage] || {};

  // ③ スコア計算
  // 基本点: 初日＆その枠だけ経験=100 / 経験者＆その枠だけ経験=75 /
  //         固定割り当て=70 / 初日か経験者で複数枠経験=50 / 未経験=25
  // 出演回数ボーナス: その枠の出演回数×2点（最大+30点）で回数が多い人を優先
  // 半年以上その枠に入っていない場合は、出演回数が多くても・固定割り当てでも
  // -30点する（最終出演日が分からない場合は下げない）
  const STALE_DAYS = 182;
  const STALE_PENALTY = 30;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  function calcScore(pos, member) {
    const base = pos.firstDayMember;
    const experienced = experienceData[base] || [];
    const isFirstDay = base === member;
    const isExperienced = experienced.includes(member);
    const expCount = experienceCountMap[member] || 0;
    const isFixed = fixedAssignments[pos.name] === member;

    let score;
    if (isFixed) {
      score = 70;
    } else if (isFirstDay && expCount === 1) {
      score = 100;
    } else if (!isFirstDay && isExperienced && expCount === 1) {
      score = 75;
    } else if ((isFirstDay || isExperienced) && expCount >= 2) {
      score = 50;
    } else {
      score = 25;
    }

    const stat = statsData[base]?.[member];
    const count = stat?.count || (isFirstDay || isExperienced ? 1 : 0);
    if (isFirstDay || isExperienced || isFixed) {
      score += Math.min(count, 15) * 2;
      if (stat?.last) {
        const last = new Date(stat.last + 'T00:00:00');
        const days = Math.floor((today - last) / 86400000);
        if (days > STALE_DAYS) score -= STALE_PENALTY;
      }
    }

    return { score, count, isFirstTime: !isFirstDay && !isExperienced && !isFixed };
  }

  // ④ 合計スコアが最大になる割り当てをハンガリアン法で求める
  // 行=ポジション、列=メンバー。メンバーが少ない場合はダミー列で埋める。
  const nPos = positions.length;
  const nMem = inputMembers.length;
  if (nMem > nPos) {
    throw new Error(`メンバー数（${nMem}人）がポジション数（${nPos}）より多いです`);
  }
  const n = Math.max(nPos, nMem);
  const scoreMatrix = [];
  const detailMatrix = [];
  for (let i = 0; i < n; i++) {
    scoreMatrix.push([]);
    detailMatrix.push([]);
    for (let j = 0; j < n; j++) {
      if (i < nPos && j < nMem) {
        const detail = calcScore(positions[i], inputMembers[j]);
        detailMatrix[i].push(detail);
        // 同点なら入力順が早いメンバーを優先するため、微小な差を付ける
        scoreMatrix[i].push(detail.score * 1000 + (nMem - j));
      } else {
        detailMatrix[i].push(null);
        scoreMatrix[i].push(0);
      }
    }
  }

  // 最大化を最小化に変換してハンガリアン法（O(n^3)）で解く
  const maxScore = Math.max(...scoreMatrix.flat());
  const cost = scoreMatrix.map(row => row.map(s => maxScore - s));
  const u = new Array(n + 1).fill(0);
  const v = new Array(n + 1).fill(0);
  const p = new Array(n + 1).fill(0);   // p[j] = 列jに割り当てられた行（1-indexed）
  const way = new Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(n + 1).fill(Infinity);
    const used = new Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  const assignment = new Array(n).fill(-1); // 行i → 列
  for (let j = 1; j <= n; j++) {
    if (p[j] !== 0) assignment[p[j] - 1] = j - 1;
  }

  // ⑤ 最終結果をポジションの順で返却（割り当て無しは「―」）
  return positions.map((pos, i) => {
    const j = assignment[i];
    if (j >= 0 && j < nMem) {
      const detail = detailMatrix[i][j];
      return {
        positionName: pos.name,
        member: inputMembers[j],
        score: detail.score,
        count: detail.count,
        isFirstTime: detail.isFirstTime
      };
    }
    return {
      positionName: pos.name,
      member: '―',
      score: 0,
      count: 0,
      isFirstTime: false
    };
  });
}
