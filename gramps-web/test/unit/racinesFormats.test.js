import {describe, it, expect, afterEach} from 'vitest'
import {
  displaySurname,
  getNameConvention,
  leadingSurname,
  personProfileName,
  setNameConvention,
} from '../../src/personName.js'
import {
  applyRacinesFormats,
  RACINES_DEFAULT_LANG,
} from '../../src/RacinesFormats.js'
import {formatChartName} from '../../src/charts/util.js'
import {chartNameDisplayFormat} from '../../src/util.js'

const GRAMPS_WEB = {
  surnameFirst: false,
  upperSurname: false,
  comma: true,
  unknown: '',
}

describe('Racines naming convention (« DUPONT Jean »)', () => {
  afterEach(() => setNameConvention(GRAMPS_WEB))

  it('keeps the Gramps Web convention until Racines applies its own', () => {
    expect(getNameConvention()).toEqual(GRAMPS_WEB)
    expect(
      personProfileName({name_given: 'Jean', name_surname: 'Dupont'})
    ).toBe('Jean Dupont')
  })

  it('puts the surname first, in capitals, without comma', () => {
    applyRacinesFormats()
    const p = {name_given: 'Jean Marie', name_surname: 'Dupré'}
    expect(personProfileName(p)).toBe('DUPRÉ Jean Marie')
    expect(formatChartName(p)).toBe('DUPRÉ Jean Marie')
    expect(formatChartName(p, chartNameDisplayFormat.givenThenSurname)).toBe(
      'Jean Marie DUPRÉ'
    )
    expect(displaySurname('de la Fontaine')).toBe('DE LA FONTAINE')
    expect(leadingSurname('Martin')).toBe('MARTIN')
    expect(leadingSurname('')).toBe('…')
    expect(personProfileName({name_given: 'Jean'})).toBe('… Jean')
    expect(personProfileName({})).toBe('…')
  })

  it('says that a name is unknown instead of showing signs', () => {
    const name = (given, surname) =>
      personProfileName({name_given: given, name_surname: surname})
    expect(name('N', ',')).toBe('N ,')
    applyRacinesFormats()
    for (const [given, surname] of [
      ['N', ','],
      ['?', '?'],
      ['..', '..'],
      [';', ','],
      ['?', ''],
      ['', ','],
      ['N.', ''],
    ]) {
      expect(name(given, surname)).toBe('Nom inconnu')
    }
    expect(name('?', 'Morel')).toBe('MOREL …')
    expect(name('Marie', '?')).toBe('… Marie')
    expect(name('N', 'Morel')).toBe('MOREL N')
    expect(displaySurname(',')).toBe('')
  })

  it('speaks French by default', () => {
    expect(RACINES_DEFAULT_LANG).toBe('fr')
  })
})
