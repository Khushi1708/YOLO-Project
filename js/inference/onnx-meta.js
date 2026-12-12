/*
 * onnx-meta.js — reads structure and Ultralytics metadata straight from the bytes of an
 * .onnx file, without creating an inference session. Used to validate a model BEFORE loading it.
 *
 * It walks the protobuf wire format and only descends into the fields it needs, so even a
 * 100 MB model is parsed in milliseconds (weights are skipped, never decoded).
 */

const td = new TextDecoder();

function varint(buf, pos) {
  let result = 0, mul = 1, b;
  do {
    if (pos >= buf.length) throw new Error("Unexpected end of file (not a valid .onnx model).");
    b = buf[pos++];
    result += (b & 0x7f) * mul;
    mul *= 128;
  } while (b & 0x80);
  return [result, pos];
}

/** Calls fn(fieldNo, wireType, value) for each field in buf[start, end). value is a number or a Uint8Array view. */
function walk(buf, start, end, fn) {
  let pos = start;
  while (pos < end) {
    let key;
    [key, pos] = varint(buf, pos);
    const field = Math.floor(key / 8), wire = key % 8;
    if (wire === 0) {
      let v; [v, pos] = varint(buf, pos); fn(field, wire, v);
    } else if (wire === 2) {
      let len; [len, pos] = varint(buf, pos);
      if (pos + len > end) throw new Error("Corrupt model file (field overruns its container).");
      fn(field, wire, buf.subarray(pos, pos + len));
      pos += len;
    } else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error("Unsupported protobuf wire type " + wire + " (not a valid .onnx model).");
  }
}

function parseValueInfo(bytes) {
  const info = { name: "", elemType: 0, shape: null };
  walk(bytes, 0, bytes.length, (f, w, v) => {
    if (f === 1 && w === 2) info.name = td.decode(v);
    else if (f === 2 && w === 2) {                       // TypeProto
      walk(v, 0, v.length, (f2, w2, v2) => {
        if (f2 === 1 && w2 === 2) {                      // tensor_type
          walk(v2, 0, v2.length, (f3, w3, v3) => {
            if (f3 === 1 && w3 === 0) info.elemType = v3;
            else if (f3 === 2 && w3 === 2) {             // shape
              info.shape = [];
              walk(v3, 0, v3.length, (f4, w4, v4) => {
                if (f4 !== 1 || w4 !== 2) return;        // Dimension
                let dim = null;
                walk(v4, 0, v4.length, (f5, w5, v5) => {
                  if (f5 === 1 && w5 === 0) dim = v5;                 // dim_value
                  else if (f5 === 2 && w5 === 2) dim = td.decode(v5);  // dim_param (dynamic axis)
                });
                info.shape.push(dim);
              });
            }
          });
        }
      });
    }
  });
  return info;
}

/** "{0: 'person', 1: 'bicycle'}" -> ['person', 'bicycle'] (ordered by index). */
export function parseNames(text) {
  if (!text) return null;
  const out = [];
  const re = /(\d+)\s*:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/g;
  let m;
  while ((m = re.exec(text))) out[Number(m[1])] = (m[2] ?? m[3]).replace(/\\(.)/g, "$1");
  return out.length && out.every((s) => typeof s === "string") ? out : null;
}

/** "[640, 640]" -> [640, 640] */
export function parseIntList(text) {
  if (!text) return null;
  const nums = String(text).match(/\d+/g);
  return nums ? nums.map(Number) : null;
}

/**
 * @param {ArrayBuffer|Uint8Array} data
 * @returns {{irVersion:number, opsets:{domain:string,version:number}[], producer:string, producerVersion:string,
 *            metadata:Record<string,string>, inputs:object[], outputs:object[], names:string[]|null, imgsz:number[]|null}}
 */
export function parseOnnx(data) {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const model = { irVersion: 0, opsets: [], producer: "", producerVersion: "", metadata: {}, inputs: [], outputs: [], graphFound: false };

  walk(buf, 0, buf.length, (f, w, v) => {
    if (f === 1 && w === 0) model.irVersion = v;
    else if (f === 2 && w === 2) model.producer = td.decode(v);
    else if (f === 3 && w === 2) model.producerVersion = td.decode(v);
    else if (f === 8 && w === 2) {
      const o = { domain: "", version: 0 };
      walk(v, 0, v.length, (f2, w2, v2) => {
        if (f2 === 1 && w2 === 2) o.domain = td.decode(v2);
        else if (f2 === 2 && w2 === 0) o.version = v2;
      });
      model.opsets.push(o);
    } else if (f === 14 && w === 2) {
      let k = "", val = "";
      walk(v, 0, v.length, (f2, w2, v2) => {
        if (f2 === 1 && w2 === 2) k = td.decode(v2);
        else if (f2 === 2 && w2 === 2) val = td.decode(v2);
      });
      model.metadata[k] = val;
    } else if (f === 7 && w === 2) {
      model.graphFound = true;
      walk(v, 0, v.length, (f2, w2, v2) => {
        if (f2 === 11 && w2 === 2) model.inputs.push(parseValueInfo(v2));
        else if (f2 === 12 && w2 === 2) model.outputs.push(parseValueInfo(v2));
      });
    }
  });

  if (!model.graphFound) throw new Error("This file has no model graph — it is not a valid .onnx model.");

  return {
    irVersion: model.irVersion,
    opsets: model.opsets,
    producer: model.producer,
    producerVersion: model.producerVersion,
    metadata: model.metadata,
    inputs: model.inputs,
    outputs: model.outputs,
    names: parseNames(model.metadata.names),
    imgsz: parseIntList(model.metadata.imgsz),
  };
}
