import { describe, expect, it } from 'vitest'
import { closeMatch, countVocabulary, normalize, rankSuggestions } from '../vocab'

describe('vocabulary', () => {
  const vocab = countVocabulary(
    ['Serial number', 'serial number', 'Serial number', 'Warranty', 'Color', 'Colour', 'Color', 'label', 'Label', 'Label'],
    ['text', 'text', 'ocr', 'date', 'text', 'text', 'text'],
  )

  it('counts case-insensitively and shows the most used spelling and type', () => {
    expect(vocab.find((v) => v.value === 'Serial number')).toEqual({ value: 'Serial number', count: 3, type: 'text' })
    expect(vocab.find((v) => normalize(v.value) === 'label')).toEqual({ value: 'Label', count: 3 })
    expect(vocab.map((v) => v.value)).toContain('Colour') // a different word, not merged
  })

  it('offers the existing word for a different case, punctuation or a typo', () => {
    expect(closeMatch('serial  NUMBER', vocab)?.value).toBe('Serial number')
    expect(closeMatch('Serail number', vocab)?.value).toBe('Serial number')
    expect(closeMatch('Warrenty', vocab)?.value).toBe('Warranty')
    expect(closeMatch('Serial number', vocab)).toBeUndefined() // already exact
    expect(closeMatch('Model', vocab)).toBeUndefined() // genuinely new
    expect(closeMatch('Tag', countVocabulary(['Tab']))).toBeUndefined() // too short to guess
  })

  it('ranks suggestions: popular first, then prefix, contains and near matches', () => {
    expect(rankSuggestions('', vocab, [], 2).map((v) => v.value)).toEqual(['Label', 'Serial number'])
    expect(rankSuggestions('ser', vocab).map((v) => v.value)).toEqual(['Serial number'])
    expect(rankSuggestions('number', vocab).map((v) => v.value)).toEqual(['Serial number'])
    expect(rankSuggestions('warr', vocab).map((v) => v.value)).toEqual(['Warranty'])
    expect(rankSuggestions('serail', vocab).map((v) => v.value)).toEqual(['Serial number'])
    expect(rankSuggestions('', vocab, ['label']).map((v) => v.value)).not.toContain('Label')
  })
})
