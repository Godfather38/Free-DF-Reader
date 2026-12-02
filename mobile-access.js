// Keep keyboard and screen-reader navigation in sync with the visible reader.
function configureReaderAccessibility() {
    const pane = document.querySelector('aside');
    const toggle = document.querySelector('#toggleSide');
    const panel = document.querySelector('#sidecontent');
    const tabs = Array.from(pane.querySelectorAll('[role="tab"]'));
    pane.id = 'reader-navigation';
    toggle.setAttribute('aria-controls', pane.id);
    const media = matchMedia('(max-width:720px)');
    let mobileOpen = false;
    const syncSidebar = () => {
        const open = media.matches ? document.body.classList.contains('mobileSide') : !document.body.classList.contains('focus');
        toggle.setAttribute('aria-expanded', String(open));
        const previous = mobileOpen;
        mobileOpen = media.matches && open;
        if (mobileOpen && !previous) pane.querySelector('[aria-selected="true"]')?.focus();
        if (!mobileOpen && previous && pane.contains(document.activeElement)) toggle.focus();
    };
    new MutationObserver(syncSidebar).observe(document.body,{attributes:true,attributeFilter:['class']});
    media.addEventListener('change',syncSidebar);
    syncSidebar();
    function syncTabs() {
        for (const tab of tabs) {
            tab.id = 'reader-tab-' + tab.dataset.tab;
            tab.setAttribute('aria-controls', panel.id);
            const selected = tab.getAttribute('aria-selected') === 'true';
            tab.tabIndex = selected ? 0 : -1;
            if (selected) panel.setAttribute('aria-labelledby', tab.id);
        }
    }
    for (const tab of tabs) {
        new MutationObserver(syncTabs).observe(tab,{attributes:true,attributeFilter:['aria-selected']});
        tab.addEventListener('keydown',event=>{
            const i=tabs.indexOf(tab);
            const targets={ArrowRight:(i+1)%tabs.length,ArrowLeft:(i+tabs.length-1)%tabs.length,Home:0,End:tabs.length-1};
            if (!(event.key in targets)) return;
            event.preventDefault();
            const next=tabs[targets[event.key]];
            next.click();
            next.focus();
        });
    }
    syncTabs();
    function labelDialogs() {
        for (const dialog of document.querySelectorAll('dialog')) {
            const heading = dialog.querySelector('h1,h2,h3');
            if (heading && !dialog.hasAttribute('aria-labelledby') && !dialog.hasAttribute('aria-label')) {
                heading.id ||= dialog.id+'-heading';
                dialog.setAttribute('aria-labelledby',heading.id);
            }
        }
    }
    labelDialogs();
    document.addEventListener('focusin',event=>{if(event.target.closest('dialog'))labelDialogs()});
    document.querySelector('.skip-reader').addEventListener('click',()=>document.querySelector('#reader').focus());
}
configureReaderAccessibility();


let storageWarningDocument = '';
function saveReaderState() {
    if(!S.id) return;
    const snapshot=state();
    const status=document.querySelector('#saveStatus');
    const rescue=document.querySelector('#backupNow');
    let local=false;
    try {
        localStorage.setItem('df-state-'+snapshot.id,JSON.stringify(snapshot));
        local=true;
    } catch {}
    function report(durable) {
        if (S.id!==snapshot.id) return;
        status.textContent=durable?'Saved on this device':'Changes are only in this tab';
        rescue.hidden=durable;
        if(!durable && storageWarningDocument!==S.id) {
            storageWarningDocument=S.id;
            toast('Browser storage is unavailable. Use Back up marks before closing this tab.');
        }
    }
    if(!db) {report(local);return}
    saveChain=saveChain.catch(()=>{}).then(()=>put('states',snapshot)).then(()=>report(true),()=>report(local));
}
document.querySelector('#backupNow').addEventListener('click',exportJSON);


// Expose the order and roles supplied by a tagged PDF while retaining its selectable visual text.
async function addAccessiblePageText(page, visualText) {
    try {
        const tree=await page.proxy.getStructTree();
        if(!tree || !visualText.isConnected) return;
        const pdfText=await page.proxy.getTextContent({includeMarkedContent:true});
        const stack=[], blocks=new Map();
        for(const item of pdfText.items) {
            if(item.type==='beginMarkedContent'||item.type==='beginMarkedContentProps') {stack.push(item.id || stack.at(-1));continue}
            if(item.type==='endMarkedContent') {stack.pop();continue}
            if(typeof item.str!=='string'||!item.str.trim()) continue;
            const id=stack.at(-1);
            if(!id) return;
            blocks.set(id,(blocks.get(id)||'')+item.str+(item.hasEOL?' ':''));
        }
        const tags={P:'p',H:'h2',Title:'h1',H1:'h1',H2:'h2',H3:'h3',H4:'h4',H5:'h5',H6:'h6',L:'ul',LI:'li',Table:'table',TR:'tr',TH:'th',TD:'td',THead:'thead',TBody:'tbody',TFoot:'tfoot',Em:'em',Strong:'strong',Figure:'figure'};
        const visited=new Set();
        function append(node,parent) {
            if(node.type==='content') {
                if(blocks.has(node.id) && !visited.has(node.id)){
                    parent.append(document.createTextNode(blocks.get(node.id)));
                    visited.add(node.id);
                }
                return;
            }
            const element=document.createElement(tags[node.role]||'span');
            if(node.lang)element.lang=node.lang;
            if(node.role==='Figure' && node.alt)element.setAttribute('aria-label',node.alt);
            for(const child of node.children||[])append(child,element);
            if(element.hasChildNodes()||element.hasAttribute('aria-label'))parent.append(element);
        }
        const article=document.createElement('div');
        article.className='accessible-pdf-text';
        append(tree,article);
        if(!visualText.isConnected || !article.hasChildNodes() || visited.size!==blocks.size)return;
        visualText.setAttribute('aria-hidden','true');
        visualText.after(article);
    }catch { /* Keep the original text layer available for partially tagged or unsupported pages. */ }
}

// Named samples are bundled site assets. A URL cannot ask the reader to fetch an arbitrary PDF.
if (new URLSearchParams(location.search).get('sample') === 'garden' && /^https?:$/.test(location.protocol)) {
    fetch(new URL('examples/garden-workday.pdf',location.href)).then(async response=>{
        if(!response.ok) throw Error('Sample unavailable');
        return loadFile(new File([await response.blob()],'Garden workday.pdf',{type:'application/pdf'}));
    }).catch(()=>toast('The sample packet could not be opened. You can still open a PDF from your device.'));
}
