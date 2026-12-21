//! Byte-oriented bindings for Rind's public APIs. The host keeps its signing
//! seed separate from the room key that it shares with listeners.
#![forbid(unsafe_code)]

use js_sys::Uint8Array;
use rind::{aead::RandomizedNonceKey, ed25519, rand};
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

type Output = Result<Uint8Array, JsError>;

fn rejected(_: rind::Error) -> JsError {
    JsError::new("Audio protection failed")
}

#[wasm_bindgen]
pub fn random_key() -> Output {
    let mut bytes = Zeroizing::new([0; 32]);
    rand::fill(&mut bytes[..]).map_err(rejected)?;
    Ok(Uint8Array::from(&bytes[..]))
}

fn broadcaster(seed: Vec<u8>) -> Result<ed25519::KeyPair, JsError> {
    ed25519::KeyPair::from_seed(&Zeroizing::new(seed)).map_err(rejected)
}

#[wasm_bindgen]
pub fn signing_public(seed: Vec<u8>) -> Output {
    let signer = broadcaster(seed)?;
    Ok(Uint8Array::from(signer.public_key().as_ref()))
}

#[wasm_bindgen]
pub fn sign(seed: Vec<u8>, message: &[u8]) -> Output {
    let bytes = broadcaster(seed)?.sign(message);
    Ok(Uint8Array::from(bytes.as_ref()))
}

#[wasm_bindgen]
pub fn verify(public_key: &[u8], message: &[u8], signature: &[u8]) -> bool {
    let Ok(signer) = ed25519::PublicKey::new(public_key) else {
        return false;
    };
    signer.verify(message, signature).is_ok()
}

fn room_key(raw: Vec<u8>) -> Result<RandomizedNonceKey, JsError> {
    let material = Zeroizing::new(raw);
    let key = material
        .as_slice()
        .try_into()
        .map_err(|_| JsError::new("Expected a 32-byte listening key"))?;
    Ok(RandomizedNonceKey::new(key))
}

#[wasm_bindgen]
pub fn encrypt(key: Vec<u8>, audio: Vec<u8>, aad: &[u8]) -> Output {
    let mut frame = Zeroizing::new(audio);
    let cipher = room_key(key)?;
    let nonce = cipher
        .seal_in_place_append_tag(aad, &mut *frame)
        .map_err(rejected)?;
    let mut packet = Vec::with_capacity(nonce.as_ref().len() + frame.len());
    packet.extend_from_slice(nonce.as_ref());
    packet.extend_from_slice(&frame);
    Ok(Uint8Array::from(packet.as_slice()))
}

#[wasm_bindgen]
pub fn decrypt(key: Vec<u8>, packet: Vec<u8>, aad: &[u8]) -> Output {
    let cipher = room_key(key)?;
    let mut frame = Zeroizing::new(packet);
    let (nonce, sealed) = frame
        .split_first_chunk_mut::<24>()
        .ok_or_else(|| JsError::new("Missing audio nonce"))?;
    let audio = cipher
        .open_in_place((*nonce).into(), aad, sealed)
        .map_err(rejected)?;
    Ok(Uint8Array::from(&*audio))
}
