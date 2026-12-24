//! Per-broadcast Rind contexts. The signing seed never leaves WebAssembly.
#![forbid(unsafe_code)]

use js_sys::Uint8Array;
use rind::{aead::RandomizedNonceKey, ed25519, rand};
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

type Output = Result<Uint8Array, JsError>;

fn rejected(_: rind::Error) -> JsError {
    JsError::new("Audio protection failed")
}

fn random_bytes() -> Result<Zeroizing<[u8; 32]>, JsError> {
    let mut bytes = Zeroizing::new([0; 32]);
    rand::fill(&mut bytes[..]).map_err(rejected)?;
    Ok(bytes)
}

#[wasm_bindgen]
pub fn random_key() -> Output {
    Ok(Uint8Array::from(&random_bytes()?[..]))
}

fn room_key(raw: Vec<u8>) -> Result<RandomizedNonceKey, JsError> {
    let material = Zeroizing::new(raw);
    let key = material
        .as_slice()
        .try_into()
        .map_err(|_| JsError::new("Expected a 32-byte listening key"))?;
    Ok(RandomizedNonceKey::new(key))
}

// Rind's zeroize feature clears both keys on drop. Reserve space for
// signature, nonce, sequence, a full stereo packet and authentication tag.
#[wasm_bindgen]
pub struct Sender {
    signer: ed25519::KeyPair,
    cipher: RandomizedNonceKey,
    frame: Zeroizing<Vec<u8>>,
}

#[wasm_bindgen]
impl Sender {
    #[wasm_bindgen(constructor)]
    pub fn new(key: Vec<u8>) -> Result<Self, JsError> {
        let seed = random_bytes()?;
        Ok(Self {
            signer: ed25519::KeyPair::from_seed(&seed[..]).map_err(rejected)?,
            cipher: room_key(key)?,
            frame: Zeroizing::new(Vec::with_capacity(3844 + 16)),
        })
    }

    pub fn public_key(&self) -> Uint8Array {
        Uint8Array::from(self.signer.public_key().as_ref())
    }

    pub fn seal(&mut self, audio: &[u8], aad: &[u8]) -> Output {
        if audio.is_empty() || audio.len() > 3844 {
            return Err(JsError::new("Invalid audio size"));
        }
        let frame = &mut *self.frame;
        frame.clear();
        frame.extend_from_slice(audio);
        let nonce = self
            .cipher
            .seal_in_place_append_tag(aad, frame)
            .map_err(rejected)?;
        let mut packet = Vec::with_capacity(88 + frame.len());
        packet.resize(64, 0);
        packet.extend_from_slice(nonce.as_ref());
        packet.extend_from_slice(frame);
        let signature = self.signer.sign(&packet[64..]);
        packet[..64].copy_from_slice(signature.as_ref());
        Ok(Uint8Array::from(packet.as_slice()))
    }
}

#[wasm_bindgen]
pub struct Receiver {
    signer: ed25519::PublicKey,
    cipher: RandomizedNonceKey,
}

#[wasm_bindgen]
impl Receiver {
    #[wasm_bindgen(constructor)]
    pub fn new(key: Vec<u8>, public_key: &[u8]) -> Result<Self, JsError> {
        Ok(Self {
            signer: ed25519::PublicKey::new(public_key).map_err(rejected)?,
            cipher: room_key(key)?,
        })
    }

    pub fn open(&self, packet: Vec<u8>, aad: &[u8]) -> Output {
        if !(105..=3948).contains(&packet.len()) {
            return Err(JsError::new("Invalid packet size"));
        }
        let mut packet = Zeroizing::new(packet);
        let (signature, sealed) = packet.split_at_mut(64);
        self.signer.verify(sealed, signature).map_err(rejected)?;
        let (nonce, ciphertext) = sealed.split_at_mut(24);
        let nonce: [u8; 24] = nonce
            .try_into()
            .map_err(|_| JsError::new("Invalid nonce"))?;
        let audio = self
            .cipher
            .open_in_place(nonce.into(), aad, ciphertext)
            .map_err(rejected)?;
        Ok(Uint8Array::from(&*audio))
    }
}
