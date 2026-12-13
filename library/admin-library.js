DFC.ready.then(() => {
    const $ = s => document.querySelector(s), esc = DFC.esc;
    let lib = JSON.parse(JSON.stringify(DFC.get('library', { ebooks: [], market: [], borrow: [], loans: [], waOwner: '' })));
    const save = () => { DFC.set('library', lib); DFC.publish().then(() => alert('Published')).catch(e => alert(e.message)) };

    function filePicker(cb) { // upload via DFC.publish()'s lift() — returns relative path
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/pdf,image/*';
        inp.onchange = async () => {
            const f = inp.files[0]; if (!f) return;
            const reader = new FileReader(); reader.onload = () => cb(reader.result, f.name); reader.readAsDataURL(f)
        };
        inp.click();
    }
    // Similar row editors for ebooks/market/borrow: title, author, desc, cover (image), pdf (ebooks only), price, wa
    // … (render rows with data-index, bind inputs to lib.ebooks[i].t etc.)
    $('#libSave').onclick = save;
});
