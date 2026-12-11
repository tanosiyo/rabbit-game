(() => {
  const SIZE = 11;
  const CENTER = 5;
  const MAX_SHAKES = 4;
  const STEPS_TO_REROLL = 20;
  const captureDistanceRates = {1: 38, 2: 58, 3: 78, 4: 98};
  const manualRerollDistanceRates = {1: 28, 2: 48, 3: 68, 4: 88};
  // 端・角の草むらは記事の体感値を参考に、継続率を約2/3（67%）に補正する。
  const edgeCornerContinuationRate = 67;
  const field = document.getElementById("field");
  const $ = id => document.getElementById(id);

  const RECORD_KEY = "rabbitFieldRecords_v1";
  function loadRecords(){
    try {
      const saved = JSON.parse(localStorage.getItem(RECORD_KEY) || "{}");
      return {
        highScore: Number.isFinite(saved.highScore) ? Math.max(0, saved.highScore) : 0,
        bestChain: Number.isFinite(saved.bestChain) ? Math.max(0, saved.bestChain) : 0
      };
    } catch {
      return {highScore:0, bestChain:0};
    }
  }
  let records = loadRecords();
  function saveRecords(){
    try { localStorage.setItem(RECORD_KEY, JSON.stringify(records)); }
    catch { say("記録を保存できませんでした。ブラウザの保存設定を確認してね。"); }
  }

  let player = {x:CENTER, y:CENTER};
  // 揺れ草は移動しても消えない。各パッチは出現時の距離と確率を保持する。
  let shakes = new Map();
  let chain = 0, bestChain = records.bestChain, highScore = records.highScore, points = 0, steps = 0;
  let counts = {white:0,brown:0,yellow:0};
  let locked = false;

  function key(x,y){ return `${x},${y}`; }
  function inBounds(x,y){ return x>=0 && x<SIZE && y>=0 && y<SIZE; }

  // 斜めを含む距離。距離2の斜め2マスも「2」として扱う。
  function tileDistance(a,b){ return Math.max(Math.abs(a.x-b.x), Math.abs(a.y-b.y)); }

  // 外周のマス（四隅を含む）は、草むらの色に関係なく67%に補正。
  function isEdgeOrCorner(x,y){
    return x===0 || y===0 || x===SIZE-1 || y===SIZE-1;
  }

  function render(){
    field.innerHTML = "";
    for(let y=0;y<SIZE;y++){
      for(let x=0;x<SIZE;x++){
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "cell";
        cell.setAttribute("role","gridcell");
        cell.setAttribute("aria-label",`${y+1}行${x+1}列`);
        const patch = shakes.get(key(x,y));
        const type = patch?.type;
        if(type) cell.classList.add(`shake-${type}`);
        if(player.x===x && player.y===y) cell.classList.add("player");
        const mark = document.createElement("span");
        mark.className = "mark";
        if(player.x===x && player.y===y) mark.textContent = "🦁";
        else if(type==="green") mark.textContent = "〰";
        else if(type==="red") mark.textContent = "〰";
        else if(type==="gold") mark.textContent = "✦";
        cell.appendChild(mark);
        const edge = document.createElement("span");
        edge.className = "edge";
        cell.appendChild(edge);
        cell.addEventListener("click",()=>moveTo(x,y));
        field.appendChild(cell);
      }
    }
    $("chain").textContent = chain;
    $("bestChain").textContent = bestChain;
    $("highScore").textContent = highScore;
    $("points").textContent = points;
    $("steps").textContent = `${steps} / ${STEPS_TO_REROLL}`;
    const canReroll = steps >= STEPS_TO_REROLL;
    $("remaining").textContent = canReroll ? "再抽選可能" : `${STEPS_TO_REROLL-steps}歩`;
    $("scanBtn").disabled = !canReroll || locked;
    $("scanBtn").textContent = canReroll ? "草むらを再抽選する（Y）" : `再抽選まであと${STEPS_TO_REROLL-steps}歩`;
    const mobileScanBtn = $("mobileScanBtn");
    if(mobileScanBtn){
      mobileScanBtn.disabled = !canReroll || locked;
      $("mobileScanLabel").textContent = canReroll ? "草むらを再抽選" : `あと${STEPS_TO_REROLL-steps}歩`;
    }
    $("whiteCount").textContent = counts.white;
    $("brownCount").textContent = counts.brown;
    $("yellowCount").textContent = counts.yellow;
  }

  function say(message){ $("message").textContent = message; }
  let toastTimer;
  function toast(message){
    const el=$("toast"); el.textContent=message; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove("show"),1500);
  }

  function chooseType(){
    // 光る草むらの発生率は、緑・赤で黄色ウサギが出る確率と同じ。
    // 1か所ごとに独立して抽選する。
    const glowChance = yellowNumerator(chain) / 65536;
    const r = Math.random();
    if(r < glowChance) return "gold";
    if(r < glowChance + 0.22) return "red";
    return "green";
  }

  function reroll(source="capture"){
    const rates = source === "manual" ? manualRerollDistanceRates : captureDistanceRates;
    // 再抽選が実行されたときは、既存の揺れ草を全て消して新しく配置する。
    // 通常移動ではこの関数を呼ばないため、歩いただけでは揺れ草は消えない。
    shakes.clear();
    // 記事の方式を参考に、距離1・2・3・4の各リングから1マスずつ抽選。
    // リングごとに8*d個の候補座標から選び、フィールド外ならその距離の揺れは発生しない。
    // そのためフィールド端・角では揺れ草の数が少なくなることがある。
    for(let distance=1; distance<=MAX_SHAKES; distance++){
      const ring=[];
      for(let dy=-distance; dy<=distance; dy++){
        for(let dx=-distance; dx<=distance; dx++){
          if(Math.max(Math.abs(dx),Math.abs(dy))===distance){
            ring.push({x:player.x+dx,y:player.y+dy});
          }
        }
      }
      const chosen=ring[Math.floor(Math.random()*ring.length)];
      if(!inBounds(chosen.x,chosen.y)) continue;
      const type = chooseType();
      shakes.set(key(chosen.x,chosen.y),{
        type,
        distance,
        // 光る草むらは場所や距離に関係なく連鎖継続100%。
        // 端・角の67%補正は緑・赤の草むらにのみ適用する。
        continuationRate: type === "gold"
          ? 100
          : (isEdgeOrCorner(chosen.x,chosen.y)
              ? edgeCornerContinuationRate
              : (rates[distance] ?? captureDistanceRates[distance]))
      });
    }
    say(source === "manual" ? "手動で草むらを全て再抽選したよ。連鎖数は維持されるよ。" : "捕獲後、草むらを全てリセットして新しく配置したよ。");
    render();
    if(shakes.size===0){
      endGame("草むらは静かだった……");
    }
  }

  function continuationChance(patch){
    // 出現時に確定した継続率を使う。端・角の67%は光る草むらにも適用済み。
    return patch.continuationRate ?? captureDistanceRates[patch.distance] ?? 0;
  }

  // 緑・赤共通の黄色ウサギ出現率。連鎖数0～39は指定式、40以上は328/65536。
  function yellowNumerator(chainCount){
    if(chainCount >= 40) return 328;
    return Math.ceil(65535 / (8200 - 200 * Math.max(0, chainCount)));
  }
  function randomRabbit(type, chainCount){
    if(type === "gold") return "yellow";
    if(Math.random() < yellowNumerator(chainCount) / 65536) return "yellow";
    return type === "red" ? "brown" : "white";
  }
  const rabbitNames={white:"白ウサギ",brown:"茶ウサギ",yellow:"黄色ウサギ"};
  const rabbitPoints={white:10,brown:15,yellow:30};

  function moveTo(x,y){
    if(locked || !inBounds(x,y)) return;
    const dx=x-player.x, dy=y-player.y;
    if(Math.max(Math.abs(dx),Math.abs(dy))!==1){
      say("1回の移動は隣のマスまでだよ。");
      return;
    }
    player={x,y};
    steps++;
    // 歩いて離れても、既に出現している揺れ草は消さずに維持する。
    const hit=shakes.get(key(x,y));
    if(hit){
      capture(hit,{x,y});
      return;
    }
    if(steps===STEPS_TO_REROLL){
      say("20歩到達！再抽選が可能になったよ。ボタンを押すと草むらを再抽選できるよ。");
    } else if(steps>STEPS_TO_REROLL){
      say("再抽選可能！ボタンを押すまで、今の草むらはそのままだよ。");
    } else {
      say("移動中…揺れている草むらを探そう。");
    }
    render();
  }

  let previousPatchType = null;
  function capture(patch,pos){
    const type = patch.type;
    const chance=continuationChance(patch);
    const rabbit=randomRabbit(type, chain);
    counts[rabbit]++;
    const gained=rabbitPoints[rabbit];
    points+=gained;
    chain++;
    bestChain=Math.max(bestChain,chain);
    const newRecord = points > highScore || bestChain > records.bestChain;
    if(points > highScore) highScore = points;
    records.highScore = Math.max(records.highScore, highScore);
    records.bestChain = Math.max(records.bestChain, bestChain);
    if(newRecord) saveRecords();
    shakes.delete(key(pos.x,pos.y));
    say(`${rabbitNames[rabbit]}を捕まえた！ +${gained}ポイント。連鎖継続判定：${chance}%`);
    toast(`${rabbitNames[rabbit]} GET! +${gained} pt`);
    render();
    locked=true;
    setTimeout(()=>{
      locked=false;
      // 赤と緑を交互に踏むと連鎖終了。光る揺れは色制限を解除する。
      const colorMismatch = type !== "gold" && previousPatchType !== null && previousPatchType !== type;
      if(colorMismatch){
        endGame("赤と緑の揺れを切り替えたため、連鎖終了！");
        return;
      }
      const success=Math.random()*100<chance;
      if(success){
        previousPatchType = type === "gold" ? null : type;
        // 捕獲後は場の揺れ草を全てリセットして、新しい4か所を抽選する。
        // 連鎖数は維持し、捕獲時用の継続確率を使う。
        steps=0;
        reroll("capture");
        say(type==="gold" ? `光る揺れ！黄色ウサギを捕獲！色制限解除。連鎖継続！（継続率 ${chance}%）` : `連鎖継続！次の草むらが揺れた！（継続率 ${chance}%）`);
      }else{
        endGame(`連鎖終了…（継続判定 ${chance}% に失敗）。`);
      }
    },650);
  }

  function endGame(message){
    locked = true;
    // ゲーム終了時も、場に残っている揺れ草は表示したままにする。
    say(`${message} 最終連鎖数：${chain}／ポイント：${points}。『最初から』で再挑戦できるよ。`);
    render();
  }

  function move(dir){
    const deltas={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]};
    const [dx,dy]=deltas[dir];
    moveTo(player.x+dx,player.y+dy);
  }

  function manualReroll(){
    if(!locked && steps>=STEPS_TO_REROLL){
      steps=0;
      reroll("manual");
    } else if(!locked) {
      say(`再抽選まであと${STEPS_TO_REROLL-steps}歩だよ。`);
    }
  }

  document.addEventListener("keydown",e=>{
    if(e.key.toLowerCase()==="y"){
      e.preventDefault();
      manualReroll();
      return;
    }
    const map={ArrowUp:"up",w:"up",W:"up",ArrowDown:"down",s:"down",S:"down",ArrowLeft:"left",a:"left",A:"left",ArrowRight:"right",d:"right",D:"right"};
    const dir=map[e.key];
    if(dir){e.preventDefault();move(dir);}
  });
  document.querySelectorAll("[data-move]").forEach(btn=>btn.addEventListener("click",()=>move(btn.dataset.move)));

  function runCommand(){
    if(locked) return;
    const command=$("commandInput").value.trim();
    if(command === "40"){
      chain=40;
      previousPatchType=null;
      steps=0;
      reroll("capture");
      if(!locked) say("コマンド成功！連鎖数を40に設定したよ。40連鎖時の確率で草むらを再抽選したよ。");
      render();
      $("commandInput").value="";
    }else{
      say("そのコマンドは使えないよ。");
    }
  }
  $("commandBtn").addEventListener("click",runCommand);
  $("commandInput").addEventListener("keydown",e=>{
    if(e.key === "Enter"){ e.preventDefault(); runCommand(); }
  });

  $("scanBtn").addEventListener("click",manualReroll);
  $("mobileScanBtn").addEventListener("click",manualReroll);
  $("restartBtn").addEventListener("click",()=>{
    player={x:CENTER,y:CENTER}; chain=0; bestChain=records.bestChain; highScore=records.highScore; points=0; steps=0;
    counts={white:0,brown:0,yellow:0}; locked=false; previousPatchType=null;
    reroll("capture"); say("新しいゲームを開始！揺れている草むらを探そう。");
  });

  reroll("capture");
  render();
})();