use std::collections::HashMap;

use typst::foundations::Bytes;
use typst::layout::PagedDocument;

use super::world::TypstWorld;

pub fn compile_to_pdf(content: &str) -> Result<Vec<u8>, crate::Error> {
    document_to_pdf(&compile_document(content, HashMap::new())?)
}

// Compile avec les fichiers fournis (images jointes, issue 807).
pub fn compile_document(
    content: &str,
    files: HashMap<String, Bytes>,
) -> Result<PagedDocument, crate::Error> {
    let world = TypstWorld::with_files(content.to_string(), files);
    typst::compile(&world)
        .output
        .map_err(|errors| crate::Error::TypstCompile(format!("{:?}", errors)))
}

pub fn document_to_pdf(document: &PagedDocument) -> Result<Vec<u8>, crate::Error> {
    let options = typst_pdf::PdfOptions::default();
    typst_pdf::pdf(document, &options)
        .map_err(|errors| crate::Error::TypstPdf(format!("{:?}", errors)))
}
