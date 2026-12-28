import AccountEntry, { AccountAvatar } from "../AccountEntry";
import { TaskButton } from "../TaskCenter";
import ThemeButton from "../ThemeButton";
import "./daylight.css";
import { userCredits } from "../../lib/credits";
import React, {useEffect,useLayoutEffect,useRef,useState} from "react";
import PromptReferences from "../PromptReferences";
import swift from "./posterflow-swift.svg";
import { Aperture, ArrowUpRight, BookOpen, ChartNoAxesCombined, ChevronDown, ChevronRight, Download, ExternalLink, Gift, Globe2, Grid2X2, FolderHeart, House, Layers3, LayoutGrid, LibraryBig, ListChecks, PanelLeftClose, PanelLeftOpen, UserRound, Users, X } from "lucide-react";
import { CREATION_LINKS, CREATION_SECTIONS, SHORTCUTS, restoreNavSections } from "./studioNavSections.js";
import "./studio-mobile-navigation.css";

const SECTION_PREFERENCE = "posterflow.sidebar.sections.v1";

function SectionHeading({ section, number, label, folded, onToggle, disabled }) {
  return <button type="button" className="studio-nav-caption" aria-controls={`studio-${section}-navigation`}
    aria-expanded={!folded} disabled={disabled} onClick={() => onToggle(section)}>
    {label}<span aria-hidden="true">{number}<ChevronDown size={13} /></span>
  </button>;
}

const TAVERN_RESOURCES = [
  { label: "Chub 热门广场", href: "https://chub.ai/home?segment=trending&page=1" },
  { label: "Chub 世界书", href: "https://chub.ai/lorebooks?excludetopics=&first=20&page=1&namespace=*&search=&include_forks=true&nsfw=false&nsfw_only=false&require_custom_prompt=false&require_example_dialogues=false&require_images=false&require_expressions=false&nsfl=false&asc=false&min_ai_rating=0&min_tokens=50&max_tokens=100000&chub=true&require_lore=false&exclude_mine=true&require_lore_embedded=false&require_lore_linked=false&language=&sort=trending&min_tags=2&topics=&special_mode=&name_like=&only_mine=&inclusive_or=false&recommended_verified=false&require_alternate_greetings=false&max_days_ago=&min_users_chatted=" },
  { label: "JanitorAI", href: "https://jani.com/" },
  { label: "AI Character Cards", href: "https://aicharactercards.com/" },
  { label: "Pygmalion", href: "https://pygmalion.chat/explore" },
];

function TavernResources({ detailsRef, guideTarget = true }) {
  return <details ref={detailsRef} className="studio-prompt-library studio-tavern-resources">
    <summary data-tavern-guide={guideTarget ? "resources" : undefined}><LibraryBig size={18} aria-hidden="true" /><span>酒馆资源</span><ChevronDown size={14} className="studio-prompt-chevron" aria-hidden="true" /></summary>
    <div id={guideTarget ? "studio-tavern-resource-links" : undefined} data-tavern-guide={guideTarget ? "sites" : undefined}>
      <p className="studio-resource-note"><Globe2 size={13} aria-hidden="true" /><span>部分网站需要代理访问</span></p>
      {TAVERN_RESOURCES.map(link => <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer"><span>{link.label}</span><ExternalLink size={14} aria-hidden="true" /></a>)}
    </div>
  </details>;
}

const MOBILE_TABS = [
  { id: "home", label: "首页", icon: House },
  { id: "community", label: "广场", icon: Globe2 },
  { id: "create", label: "创作", icon: LayoutGrid },
  { id: "tasks", label: "任务", icon: ListChecks },
  { id: "mine", label: "我的", icon: UserRound },
];

const openInstall = () => window.dispatchEvent(new Event("posterflow:install"));

function MobileDock({ onOpenHistory, area, onAreaChange, accountName, session, account, accountLoading, onOpenAuth, onOpenAccount, onOpenMetrics, onOpenRecharge, onOpenReferrals, onOpenCommunity }) {
  const [sheet, setSheet] = useState(null);
  const dialog = useRef(null);
  const mobile = useRef(null);
  useEffect(() => {
    mobile.current = window.matchMedia("(max-width: 1023px)");
    const onResize = () => { if (!mobile.current.matches) dialog.current?.close(); };
    mobile.current.addEventListener("change", onResize);
    return () => mobile.current.removeEventListener("change", onResize);
  }, []);
  useLayoutEffect(() => {
    if (sheet && !dialog.current.open) dialog.current.showModal();
  }, [sheet]);
  function run(action) {
    dialog.current.close();
    action();
  }
  const destinations = sheet === "create"
    ? CREATION_LINKS.filter(item => item.id !== "home").map(item => ({ ...item, action: () => onAreaChange(item.id) }))
    : [
          { label: "我的作品", icon: FolderHeart, action: onOpenHistory },
          { label: "创作素材", icon: Layers3, action: () => onAreaChange("materials") },
          { label: "模型一览", icon: Grid2X2, action: () => onAreaChange("models") },
          { label: "购买积分", icon: ArrowUpRight, action: onOpenRecharge },
          { label: "邀请奖励", icon: Gift, action: onOpenReferrals },
          { label: "QQ交流群", icon: Users, action: onOpenCommunity },
          ...(session && account?.is_admin ? [{ label: "管理员控制台", icon: ChartNoAxesCombined, action: onOpenMetrics }] : []),
        ];
  const activeTab = sheet || (['home','community'].includes(area) ? area : CREATION_LINKS.some(item => item.id === area) ? "create" : "mine");
  return <>
    <nav className="studio-phone-dock" aria-label="手机主导航">
      {MOBILE_TABS.map(tab => tab.id === "tasks" ? <TaskButton key={tab.id} variant="phone"/> : <button type="button" key={tab.id} className={activeTab === tab.id ? "is-active" : undefined}
        aria-label={tab.id === "community" ? "作品广场" : undefined}
        aria-current={tab.id === area ? "page" : undefined}
        aria-haspopup={['home','community'].includes(tab.id) ? undefined : "dialog"}
        onClick={() => ['home','community'].includes(tab.id) ? onAreaChange(tab.id) : setSheet(tab.id)}>
        <span><tab.icon size={20} strokeWidth={1.75} aria-hidden="true" /></span>{tab.label}
      </button>)}
    </nav>
    <dialog ref={dialog} className="studio-phone-sheet" aria-labelledby="studio-phone-sheet-title"
      onClose={() => setSheet(null)} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      {sheet && <section>
        <header><h2 id="studio-phone-sheet-title">{MOBILE_TABS.find(tab => tab.id === sheet)?.label}</h2>
          <button type="button" aria-label="关闭菜单" onClick={() => dialog.current.close()}><X size={20} /></button></header>
        {sheet === "mine" && <button type="button" className="studio-phone-profile" onClick={() => run(session ? onOpenAccount : onOpenAuth)}>
          <AccountAvatar/><span><strong>{accountName}</strong>{session && <small>平台积分 · {accountLoading ? "同步中…" : userCredits(account?.credits?.balance, account?.is_admin)}</small>}</span><ChevronRight size={17} />
        </button>}
        <div className="studio-phone-links">{destinations.map(item => <button type="button" key={item.label} data-area={item.id} onClick={() => run(item.action)}>
          <item.icon size={19} aria-hidden="true" />{item.label}</button>)}</div>
        {sheet === "mine" && <>
          <PromptReferences /><TavernResources guideTarget={false} />
          <button type="button" className="studio-phone-install" onClick={() => run(openInstall)}><Download size={17} />添加到手机桌面</button>
        </>}
      </section>}
    </dialog>
  </>;
}

export default function StudioNavigation({ area, guideResourcesOpen, onAreaChange, session, account, accountLoading, onOpenAuth, onOpenAccount, onOpenMetrics, onOpenRecharge, onOpenReferrals, onOpenHistory, onOpenCommunity }) {
  const [savedCollapsed,setCollapsed]=useState(()=>{try{return localStorage.getItem('posterflow.sidebar.collapsed.v1')==='1';}catch{return false;}});
  const collapsed = savedCollapsed && !guideResourcesOpen;
  const [folded, setFolded] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SECTION_PREFERENCE));
      return restoreNavSections(saved);
    } catch { return restoreNavSections(); }
  });
  const toolsFolded = Boolean(folded.secondary && !guideResourcesOpen);
  function toggleSection(section) {
    setFolded(previous => ({...previous, [section]: !previous[section]}));
  }
  useEffect(() => {
    try { localStorage.setItem(SECTION_PREFERENCE, JSON.stringify(folded)); } catch {}
  }, [folded]);
  const noTopbar = ["agent", "chat", "canvas", "tavern", "community", "3d", "game"].includes(area);
  const compactMobile = ["home", "canvas", "ppt", "3d", "game"].includes(area);
  const tavernResources = useRef(null);
  useLayoutEffect(() => {
    if (!guideResourcesOpen) return;
    const details = tavernResources.current;
    const previouslyOpen = details.open;
    details.open = true;
    return () => { details.open = previouslyOpen; };
  }, [guideResourcesOpen]);
  const sidebar = useRef(null);
  useEffect(() => {
    const button = sidebar.current?.querySelector('.studio-primary-nav > [aria-current="page"]');
    const nav = button?.parentElement;
    if (!nav || nav.scrollWidth <= nav.clientWidth) return;
    const active = button.getBoundingClientRect();
    const bounds = nav.getBoundingClientRect();
    if (active.left < bounds.left) nav.scrollLeft += active.left - bounds.left;
    else if (active.right > bounds.right) nav.scrollLeft += active.right - bounds.right;
  }, [area, folded]);
  useEffect(()=>{try{localStorage.setItem('posterflow.sidebar.collapsed.v1',savedCollapsed?'1':'0');}catch{}},[savedCollapsed]);
  const accountName = account?.profile?.username || session?.user?.email || "登录 / 注册";
  function expandTools() {
    setFolded(previous => previous.secondary ? {...previous, secondary: false} : previous);
    setCollapsed(false);
  }
  function openTavernResources() {
    expandTools();
    if (tavernResources.current) tavernResources.current.open = true;
    requestAnimationFrame(() => tavernResources.current?.querySelector("summary")?.focus());
  }
  function areaButton(item) {
    return <button type="button" key={item.id} data-area={item.id} title={collapsed ? item.label : undefined} aria-label={item.label}
      aria-current={area === item.id ? "page" : undefined} onClick={() => onAreaChange(item.id)}>
      <item.icon size={18} strokeWidth={1.7} aria-hidden="true" /><span>{item.label}</span>
      {area === item.id && <span className="studio-nav-dot" />}
    </button>;
  }
  return (
    <aside ref={sidebar} className={`studio-nav studio-with-mobile-dock${collapsed?' is-collapsed':''}${compactMobile ? ' has-compact-tools' : ''}${guideResourcesOpen ? ' showing-resource-guide' : ''}`}>
      <div className="studio-brand"><span className="studio-brand-mark"><img src={swift} alt="" width="39" height="39"/></span><div><strong>PosterFlow<span>AI</span></strong><small>THE CREATIVE STUDIO</small></div></div>
      {area === "home" && <button type="button" className="studio-phone-install studio-phone-home-install" aria-label="添加到桌面" title="添加到桌面" onClick={openInstall}><Download size={16} />添加到桌面</button>}
      <div className="studio-nav-divider">
        {noTopbar && <TaskButton/>}
        <ThemeButton/>
        <button type="button" className="studio-nav-toggle" onClick={() => setCollapsed(value => !value)}
          aria-label={collapsed ? '展开侧栏' : '折叠侧栏'} title={collapsed ? '展开侧栏' : '折叠侧栏'}
          aria-expanded={!collapsed} aria-controls="studio-shortcuts-navigation studio-primary-navigation studio-applications-navigation studio-community-navigation studio-secondary-navigation">
          {collapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}
        </button>
      </div>
      <div className="studio-mobile-account"><ThemeButton/><TaskButton/>{session && account?.is_admin && <button type="button" onClick={onOpenMetrics} aria-label="管理员控制台"><ChartNoAxesCombined size={19} /></button>}<AccountEntry mobile/></div>
      <nav id="studio-shortcuts-navigation" className="studio-primary-nav" aria-label="常用入口">
        {SHORTCUTS.map(areaButton)}
      </nav>
      {CREATION_SECTIONS.map(({ section, number, label, items }) => <React.Fragment key={section}>
        <SectionHeading section={section} number={number} label={label} folded={folded[section]} onToggle={toggleSection}/>
        <nav id={`studio-${section}-navigation`} className="studio-primary-nav" aria-label={label} data-folded={folded[section]}>
          {items.map(areaButton)}
        </nav>
      </React.Fragment>)}
      <SectionHeading section="community" number="03" label="社区中心" folded={folded.community} onToggle={toggleSection}/>
      <nav id="studio-community-navigation" className="studio-primary-nav studio-community-nav" aria-label="社区中心" data-folded={folded.community}>
        <button type="button" title="作品广场" aria-label="作品广场" aria-current={area === "community" ? "page" : undefined} onClick={() => onAreaChange("community")}><Globe2 size={18} strokeWidth={1.7} /><span>作品广场</span>{area === "community" && <span className="studio-nav-dot" />}</button>
        <button type="button" title="QQ交流群" aria-label="QQ交流群" aria-haspopup="dialog" onClick={onOpenCommunity}><Users size={18} strokeWidth={1.7} /><span>QQ交流群</span></button>
      </nav>
      <SectionHeading section="secondary" number="04" label="资料与工具" folded={toolsFolded} onToggle={toggleSection} disabled={guideResourcesOpen}/>
      <nav id="studio-secondary-navigation" className="studio-secondary-nav" aria-label="资料与工具" data-folded={toolsFolded}>
        <button type="button" title="创作素材" aria-label="创作素材" aria-current={area === "materials" ? "page" : undefined} onClick={() => onAreaChange("materials")}><Layers3 size={18} />创作素材</button>
        <PromptReferences />
        <button type="button" className="studio-collapse-inspiration" title="创作灵感" aria-label="展开创作灵感" onClick={expandTools}><BookOpen size={18}/></button>
        <TavernResources detailsRef={tavernResources} />
        <button type="button" data-tavern-guide="resources" className="studio-collapse-resources" title="酒馆资源" aria-label="展开酒馆资源" aria-controls="studio-tavern-resource-links" onClick={openTavernResources}><LibraryBig size={18} aria-hidden="true" /></button>
        <button type="button" title="模型一览" aria-label="模型一览" aria-current={area === "models" ? "page" : undefined} onClick={() => onAreaChange("models")}><Grid2X2 size={18} />模型一览</button>
        <button type="button" title="我的作品 · 历史记录与本机作品" aria-label="我的作品" aria-haspopup="dialog" onClick={onOpenHistory}><FolderHeart size={18} />我的作品</button>
        <button type="button" title="邀请奖励" aria-label="邀请奖励" onClick={onOpenReferrals}><Gift size={18} />邀请奖励</button>
        <button type="button" title="购买积分" aria-label="购买积分" className="studio-mobile-tool" onClick={onOpenRecharge}><ArrowUpRight size={18} />购买积分</button>
      </nav>
      <div className="studio-nav-bottom">
        <div className="studio-credit-card"><span>平台积分 <Aperture size={14} /></span><strong>{session ? (accountLoading ? "同步中…" : userCredits(account?.credits?.balance, account?.is_admin)) : "从灵感开始"}</strong><button type="button" onClick={onOpenRecharge}>购买积分 <ArrowUpRight size={15} /></button></div>
        {session && account?.is_admin && <button type="button" title="管理员控制台" aria-label="管理员控制台" className="studio-admin-link" onClick={onOpenMetrics}><ChartNoAxesCombined size={17} />管理员控制台<ChevronRight size={14} /></button>}
      </div>
      <MobileDock {...{onOpenHistory, area, onAreaChange, accountName, session, account, accountLoading, onOpenAuth, onOpenAccount, onOpenMetrics, onOpenRecharge, onOpenReferrals, onOpenCommunity}} />
    </aside>
  );
}
