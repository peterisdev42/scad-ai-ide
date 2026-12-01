import { PNG } from 'pngjs'
import { countValidatedStlTriangles, decodeMesh } from '../mesh/decode'

export function validateRenderedMesh(content: Buffer, format: 'stl' | '3mf') {
    const triangles = format === 'stl' ? countValidatedStlTriangles(content) : decodeMesh(content, format).rawTriangles
    if (!triangles) throw new Error(`OpenSCAD produced a ${format.toUpperCase()} file without any triangles.`)
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

export function validateRenderedPng(content: Buffer, size: [number, number]) {
    const [width, height] = size
    if (content.length < 24 || !content.subarray(0, 8).equals(pngSignature) || content.readUInt32BE(16) !== width || content.readUInt32BE(20) !== height) {
        throw new Error('PNG header/dimensions do not match the requested image size.')
    }
    const png = PNG.sync.read(content, { checkCRC: true })
    if (png.width !== width || png.height !== height) throw new Error('PNG dimensions do not match the requested image size.')
}
